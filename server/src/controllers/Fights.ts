import {
  FightCreateResponse, FightGetResponse, FightLogTemplateCount,
  InvalidAPIUseError, LimitError, NotFoundError,
  canLevelUp, getCalculatedBrute, getFightsLeft,
  getXPNeeded,
  isUuid,
  isWinner,
  randomBetween,
} from '@labrute/core';
import {
  InventoryItemType,
  LogType, Prisma, PrismaClient,
} from '@labrute/prisma';
import dayjs from 'dayjs';
import type { Request, Response } from 'express';
import { auth } from '../utils/auth.js';
import { getOpponents } from '../utils/brute/getOpponents.js';
import { getChristmasYear } from '../utils/christmas.js';
import { consumeInventoryItem } from '../utils/consumeInventoryItem.js';
import { claimFightCredit } from '../utils/fight/claimFightCredit.js';
import { claimFriendlyFight } from '../utils/fight/claimFriendlyFight.js';
import { generateFightWithRetry } from '../utils/fight/generateFight.js';
import { updateAchievements } from '../utils/fight/updateAchievements.js';
import { getGlobalTournamentRoundLimit, globalTournamentTypes } from '../utils/globalTournamentVisibility.js';
import { lock } from '../utils/lock.js';
import { sendError } from '../utils/sendError.js';
import { BadRequestError } from '../utils/requestValidation.js';
import { ServerState } from '../utils/ServerState.js';
import { translate } from '../utils/translate.js';
import { traced } from '../utils/trace.js';
import { increaseStats } from '../utils/stats/updateStats.js';

export const Fights = {
  get: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<FightGetResponse>,
  ) => {
    try {
      if (!isUuid(req.params.id)) {
        throw new BadRequestError(translate('invalidParameters'));
      }

      // Get fight
      const fight = await traced('fights.get.findFight', () => prisma.fight.findFirst({
        where: {
          id: req.params.id,
        },
        include: {
          tournament: {
            select: {
              date: true,
              type: true,
            },
          },
          favoritedBy: {
            select: { id: true },
          },
        },
      }));

      if (!fight) {
        throw new NotFoundError(translate('fightNotFound'));
      }

      const { tournament, ...replay } = fight;

      if (tournament && globalTournamentTypes.includes(tournament.type)) {
        const roundLimit = getGlobalTournamentRoundLimit(dayjs.utc(tournament.date));

        if (roundLimit !== undefined && replay.tournamentStep > roundLimit) {
          throw new LimitError('Fight unavailable for now');
        }
      }

      res.send(replay);
    } catch (error) {
      sendError(res, error);
    }
  },
  create: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { brute1: string, brute2: string }>,
    res: Response<FightCreateResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.body.brute1 || !req.body.brute2) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (typeof req.body.brute1 !== 'string' || typeof req.body.brute2 !== 'string') {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Get brutes
      const baseBrute1 = await traced('fights.create.findBrute1', () => prisma.brute.findFirst({
        where: {
          nameLower: req.body.brute1?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        include: {
          opponents: {
            select: { name: true },
          },
        },
      }));

      if (!baseBrute1) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const baseBrute2 = await traced('fights.create.findBrute2', () => prisma.brute.findFirst({
        where: {
          nameLower: req.body.brute2?.toLowerCase(),
          deletedAt: null,
        },
      }));

      if (!baseBrute2) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Get current modifiers
      const modifiers = await ServerState.getModifiers(prisma);

      const brute1 = getCalculatedBrute(baseBrute1, modifiers);
      const brute2 = getCalculatedBrute(baseBrute2, modifiers);

      // Check if this is an arena fight
      const arenaFight = brute1.opponents.some((opponent) => opponent.name === brute2.name);

      if (arenaFight && getFightsLeft(brute1) <= 0) {
        throw new LimitError(translate('noFightsLeft', user));
      }

      if (canLevelUp(brute1)) {
        throw new LimitError(translate('cantFightBeforeLevelingUp', user));
      }

      if (!arenaFight) {
        await claimFriendlyFight(prisma, brute1.id, user);
      }

      // Simulation collects the achievement result without writing it.
      const {
        data: generatedFight, deferredAchievements, winnerHp,
      } = await generateFightWithRetry({
        prisma,
        team1: { brutes: [brute1] },
        team2: { brutes: [brute2] },
        modifiers,
        backups: !brute1.eventId,
        achievements: arenaFight ? 'deferred' : false,
      }, `${brute1.name} and ${brute2.name}`);

      const event = arenaFight && brute1.eventId
        ? await ServerState.getCurrentEvent(prisma) : null;

      // Get XP gained (0 for non arena fights)
      // (+1 level for a win as an event brute)
      // (+0.5 level for a loss as an event brute)
      // (+2 for a win against a brute at least 2 level below you)
      // (+1 for a win against a brute at least 10 level below you)
      // (+0 otherwise)
      const levelDifference = brute1.level - brute2.level;
      const brute1Won = isWinner(brute1, generatedFight);

      let xpGained = 0;

      if (arenaFight) {
        if (brute1.eventId) {
          // Event rewards stop at the level cap; losses award half a level, rounded up.
          if (brute1.level >= (event?.maxLevel ?? 999)) {
            xpGained = 0;
          } else if (brute1Won) {
            xpGained = getXPNeeded(brute1.level + 1);
          } else {
            xpGained = Math.ceil(getXPNeeded(brute1.level + 1) / 2);
          }
        } else if (levelDifference > 10) {
          xpGained = 0;
        } else if (brute1Won) {
          xpGained = levelDifference > 2 ? 1 : 2;
        } else {
          xpGained = 1;
        }
      }

      // Sample outside the transaction so the credit row is held only during persistence.
      const newOpponents = arenaFight ? await getOpponents(prisma, brute1) : [];

      const saveFight = async (tx: Prisma.TransactionClient) => {
        const remainingCredits = arenaFight ? await claimFightCredit(tx, {
          brute: baseBrute1,
          skills: brute1.skills,
          user,
          kind: 'arena',
        }) : undefined;

        const { id: fightId } = await traced('fights.create.createFight', () => tx.fight.create({
          data: generatedFight,
          select: { id: true },
        }));

        if (arenaFight) {
          const year = getChristmasYear(new Date());

          if (year !== null) {
            const userId = user.id;
            const pet = brute1Won && Object.keys(brute1.pets).length > 0;
            const miracle = brute1Won && winnerHp === 1;

            // An atomic upsert preserves the loss streak across concurrent fights by different brutes.
            await tx.$executeRaw`
              INSERT INTO "ChristmasPlayer" ("year", "userId", wins, streak, pet, miracle)
              VALUES (${year}, ${userId}::uuid, ${Number(brute1Won)}, ${Number(!brute1Won)}, ${pet}, ${miracle})
              ON CONFLICT ("year", "userId") DO UPDATE SET
                wins = "ChristmasPlayer".wins + EXCLUDED.wins,
                streak = CASE WHEN ${brute1Won} THEN 0 ELSE "ChristmasPlayer".streak + 1 END,
                peace = "ChristmasPlayer".peace OR (NOT ${brute1Won} AND "ChristmasPlayer".streak >= 4),
                pet = "ChristmasPlayer".pet OR EXCLUDED.pet,
                miracle = "ChristmasPlayer".miracle OR EXCLUDED.miracle
            `;
          }

          await traced('fights.updateBrute.update', () => tx.brute.update({
            where: { id: brute1.id },
            data: {
              xp: { increment: xpGained },
              victories: { increment: brute1Won ? 1 : 0 },
              losses: { increment: brute1Won ? 0 : 1 },
              opponents: {
                set: newOpponents.map(({ id }) => ({ id })),
              },
              opponentsGeneratedAt: new Date(),
            },
            select: { id: true },
          }));
        }

        await traced('fights.create.createLogs', () => tx.log.createMany({
          data: [
            {
              currentBruteId: brute1.id,
              type: brute1Won ? LogType.win : LogType.lose,
              brute: brute2.name,
              fightId,
              xp: xpGained,
              template: randomBetween(0, FightLogTemplateCount - 1).toString(),
            },
            {
              currentBruteId: brute2.id,
              type: isWinner(brute2, generatedFight) ? LogType.win : LogType.lose,
              brute: brute1.name,
              fightId,
              template: randomBetween(0, FightLogTemplateCount - 1).toString(),
            },
          ],
        }));

        if (deferredAchievements) {
          await updateAchievements(tx, deferredAchievements, false, true);
        }

        return {
          fightId,
          remainingCredits,
        };
      };

      const { fightId, remainingCredits } = arenaFight
        ? await prisma.$transaction(saveFight) : await saveFight(prisma);

      if (arenaFight) {
        increaseStats({
          prisma,
          user,
          brute: brute1,
          stats: brute1Won ? {
            fights: 1,
            wins: 1,
            xpGained,
          } : {
            fights: 1,
            losses: 1,
            xpGained,
          },
        });
      }

      // Send fight id to client
      res.send({
        id: fightId,
        xpWon: arenaFight ? xpGained : 0,
        fightsLeft: remainingCredits ?? getFightsLeft(brute1),
        victories: arenaFight && brute1Won ? 1 : 0,
        losses: arenaFight && !brute1Won ? 1 : 0,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  toggleFavorite: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      await prisma.$transaction(async (tx) => {
        const fight = await lock.Fight(tx, req.params.id);

        if (!fight) {
          throw new NotFoundError(translate('fightNotFound', user));
        }

        const [favorites] = await traced('fights.toggleFavorite.findFavorites', () => tx.$queryRaw<{
          favorited: boolean;
          favoriteCount: number;
        }[]>`
          SELECT
            COALESCE(BOOL_OR("B" = ${user.id}::uuid), false) AS favorited,
            COUNT(*)::int AS "favoriteCount"
          FROM "_FavoriteFights"
          WHERE "A" = ${fight.id}::uuid
        `);

        if (!favorites) {
          throw new Error('Failed to count fight favorites');
        }

        const { favorited, favoriteCount } = favorites;

        const item = {
          type: InventoryItemType.favoriteFight,
          userId: user.id,
        };

        const member = { id: user.id };

        if (favorited) {
          await traced('fights.toggleFavorite.returnSlot', () => tx.inventoryItem.upsert({
            where: { type_userId: item },
            create: {
              ...item,
              count: 1,
            },
            update: { count: { increment: 1 } },
            select: { id: true },
          }));
        } else if (!await consumeInventoryItem(tx, item)) {
          throw new LimitError(translate('favoriteLimit', user));
        }

        await traced('fights.toggleFavorite.updateFight', () => tx.fight.update({
          where: { id: fight.id },
          data: {
            favoritedBy: favorited ? { disconnect: member } : { connect: member },
            favoriteCount: favoriteCount + (favorited ? -1 : 1),
          },
          select: { id: true },
        }));
      });

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
};

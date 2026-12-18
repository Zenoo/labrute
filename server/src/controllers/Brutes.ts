import {
  ARENA_OPPONENTS_COUNT,
  BruteGetForAdminResponse,
  BruteDeletionReason,
  BruteGetInventoryResponse,
  BruteRankings,
  BruteRestoreResponse,
  BruteUpdateEventRoundWatchedResponse,
  BrutesCreateResponse,
  BrutesExistsResponse, BrutesGetClanIdAsMasterResponse, BrutesGetDestinyResponse,
  BrutesGetFightsLeftResponse, BrutesGetForRankResponse, BrutesGetNeighborsForRankResponse,
  BrutesGetForVersusResponse,
  BrutesGetLevelUpChoicesResponse,
  BrutesGetOpponentsResponse,
  BrutesGetRankingResponse,
  DestinyBranch, EventFreeResets, ExpectedError,
  ForbiddenError,
  LimitError,
  MAX_FAVORITE_BRUTES,
  MissingElementError,
  NotFoundError,
  RESET_PRICE,
  ServerHookBrute,
  canLevelUp,
  createRandomBruteStats,
  getBruteGoldValue,
  getBruteToSave,
  getFightsLeft,
  getGoldNeededForNewBrute,
  getLevelUpChoices,
  getRandomStartingStats,
  getTieredPets,
  getTieredSkills,
  getTieredWeapons,
  getXPNeeded,
  getXPForTargetLevel,
  isNameValid,
  isUuid,
  pets,
  BruteGetForAdminRequest,
  BrutesGetForRankRequest,
  BrutesGetNeighborsForRankRequest,
  ParamsWithBruteName,
  BruteUnlockColorRequest,
  BruteResetVisualsRequest,
  isHexColor,
  colorableBodyParts,
  readColorString,
  generateColorString,
  BruteUnlockColorResponse,
  InvalidAPIUseError,
  BruteDeleteRequest,
  BrutesListBannedWordsResponse,
  BrutesRemoveBannedWordRequest,
  BrutesAddBannedWordRequest,
  BrutesGetPupilsResponse,
  BruteResetResponse,
} from '@labrute/core';
import {
  Brute, DestinyChoiceSide, DestinyChoiceType, EventStatus, Gender,
  InventoryItemType, LogType, PetName, Prisma, PrismaClient, SkillName, TournamentType,
  User,
  UserLogType,
  WeaponName,
} from '@labrute/prisma';
import dayjs from 'dayjs';
import type { Request, Response } from 'express';
import { DISCORD, LOGGER } from '../context.js';
import { auth } from '../utils/auth.js';
import { checkBody } from '../utils/brute/checkBody.js';
import { checkColors } from '../utils/brute/checkColors.js';
import { checkLevelUpAchievements } from '../utils/brute/checkLevelUpAchievements.js';
import { getOpponents } from '../utils/brute/getOpponents.js';
import { isBruteNameCollision } from '../utils/brute/isBruteNameCollision.js';
import { resetBrute } from '../utils/brute/resetBrute.js';
import { updateBruteData } from '../utils/brute/updateBruteData.js';
import { updateClanPoints } from '../utils/clan/updateClanPoints.js';
import { sendError } from '../utils/sendError.js';
import { ServerState } from '../utils/ServerState.js';
import { translate } from '../utils/translate.js';
import { increaseAchievement } from './Achievements.js';
import { traced } from '../utils/trace.js';
import { deleteBrutes } from '../utils/user/deleteUserBrutes.js';
import { lockBruteSlots } from '../utils/user/lockBruteSlots.js';
import { createBot } from '../utils/brute/generateBot.js';
import { increaseLevelUpStats } from '../utils/stats/updateStats.js';

// In-memory cache for top 15 brutes per rank (calculated daily)
type RankCache = {
  brutes: Pick<Brute, 'id' | 'name' | 'body' | 'colors' | 'gender' | 'ranking' | 'level' | 'pupilsCount' | 'ascensions'>[];
  total: number;
  updatedAt: string; // YYYY-MM-DD
};

const rankCache: Map<number, RankCache> = new Map();

/**
 * Cache top 15 brutes and total count for a specific rank
 */
const getTop15AndTotalForRank = async (prisma: PrismaClient, rank: number) => {
  const today = dayjs.utc().format('YYYY-MM-DD');

  // Check if already cached today
  const cached = rankCache.get(rank);

  if (cached && cached.updatedAt === today) {
    return cached;
  }

  let rankOrEvent: Prisma.BruteWhereInput;

  if (rank === -1) {
    rankOrEvent = { eventId: { not: null } };
  } else if (rank === BruteRankings[0]) {
    rankOrEvent = {
      eventId: null,
      ranking: rank,
    };
  } else {
    rankOrEvent = { ranking: rank };
  }

  const where = {
    ...rankOrEvent,
    deletedAt: null,
    userId: { not: null },
  };

  // Get first 15 brutes
  const topBrutes = await traced('brutes.calculateTop15.findTopBrutes', () => prisma.bruteRanking.findMany({
    where: {
      ranking: rank,
      position: { lte: 15 },
    },
    select: {
      brute: {
        select: {
          id: true,
          name: true,
          body: true,
          colors: true,
          gender: true,
          ranking: true,
          level: true,
          pupilsCount: true,
          ascensions: true,
        },
      },
    },
    orderBy: {
      position: 'asc',
    },
  }));

  // Get total count
  const total = await traced('brutes.cacheTop15.countTotal', () => prisma.brute.count({
    where,
  }));

  // Cache the results
  const result = {
    brutes: topBrutes.map(tb => tb.brute),
    total,
    updatedAt: today,
  };

  rankCache.set(rank, result);

  LOGGER.log(`Top 15 brutes and total (${total}) cached for rank ${rank} on ${today}`);

  return result;
};

// Cache top 15 for all ranks (used in daily job)
export const cacheAllTop15Rankings = async (prisma: PrismaClient) => {
  // Calculate for all standard ranks (0-11) and event brutes (-1)
  const ranks = [-1, ...BruteRankings];

  for (const rank of ranks) {
    await getTop15AndTotalForRank(prisma, rank);
  }
};

export const Brutes = {
  getForVersus: (prisma: PrismaClient) => async (
    req: Request<{
      name: string
    }>,
    res: Response<BrutesGetForVersusResponse>,
  ) => {
    try {
      const brute = await traced('brutes.getForVersus.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name.toLowerCase(),
          deletedAt: null,
        },
        select: {
          id: true,
          name: true,
          body: true,
          colors: true,
          gender: true,
          level: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError('Brute not found');
      }

      res.send(brute);
    } catch (error) {
      sendError(res, error);
    }
  },
  getForHook: (prisma: PrismaClient) => async (
    req: Request<{
      name: string
    }>,
    res: Response<ServerHookBrute>,
  ) => {
    try {
      const brute = await traced('brutes.getForHook.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
        },
        include: {
          master: {
            select: {
              id: true,
              name: true,
            },
          },
          clan: {
            select: {
              id: true,
              name: true,
            },
          },
          user: {
            select: {
              id: true,
              name: true,
              lastSeen: true,
            },
          },
          tournaments: {
            where: {
              type: TournamentType.DAILY,
              date: dayjs.utc().startOf('day').toDate(),
            },
          },
          clanRole: {
            select: {
              clanId: true,
              permissions: true,
            },
          },
          inventory: {
            select: {
              type: true,
              count: true,
            },
          },
        },
      }));

      if (!brute) {
        throw new NotFoundError('Brute not found');
      }

      if (brute.name === 'Zen') {
        LOGGER.log(`Zen lookup. Fingerprint: ${req.security?.fingerprint}, Browser ID: ${req.security?.browserId}, IP: ${req.ip}, User-Agent: ${req.headers['user-agent']}`);
      }

      res.send(brute);
    } catch (error) {
      sendError(res, error);
    }
  },
  getForAdmin: (prisma: PrismaClient) => async (
    req: Request<BruteGetForAdminRequest>,
    res: Response<BruteGetForAdminResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.params.identifier) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      const isId = isUuid(req.params.identifier);

      const brute = await traced('brutes.getForAdmin.findBrute', () => prisma.brute.findFirst({
        where: {
          id: isId ? req.params.identifier : undefined,
          nameLower: isId ? undefined : req.params.identifier.toLowerCase(),
          deletedAt: req.params.includeDeleted === 'true' ? undefined : null,
        },
        include: {
          user: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError('Brute not found');
      }

      const duplicates: (Pick<Brute, 'id' | 'name' | 'deletedAt' | 'deletionReason'> & {
        user: Pick<User, 'id' | 'name'> | null;
      })[] = [];

      if (req.params.includeDeleted === 'true' && !isId) {
        duplicates.push(...await traced('brutes.getForAdmin.findDuplicates', () => prisma.brute.findMany({
          where: {
            nameLower: req.params.identifier?.toLowerCase(),
            id: { not: brute.id },
          },
          select: {
            id: true,
            name: true,
            deletedAt: true,
            deletionReason: true,
            user: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        })));
      }

      res.send({
        brute,
        duplicates,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  isNameAvailable: (prisma: PrismaClient) => async (
    req: Request<{ name: string }>,
    res: Response<boolean>,
  ) => {
    try {
      await auth(prisma, req);

      const brute = await traced('brutes.isNameAvailable.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name.toLowerCase(),
          deletedAt: null,
        },
        select: { id: true },
      }));

      res.status(200).send(!brute);
    } catch (error) {
      sendError(res, error);
    }
  },
  create: (prisma: PrismaClient) => async (
    req: Request<never, unknown, {
      name: string,
      user: string,
      gender: Gender,
      body: string,
      colors: string,
      master: string | null,
      eventId: string | null,
    }>,
    res: Response<BrutesCreateResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req);

      // Check name length
      if (!isNameValid(req.body.name)) {
        throw new MissingElementError(translate('invalidName', authed));
      }

      if (typeof req.body.colors !== 'string' || typeof req.body.body !== 'string') {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      if (req.body.gender !== Gender.male && req.body.gender !== Gender.female) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      if (req.body.master !== null && typeof req.body.master !== 'string') {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      // Check colors validity
      checkColors(authed, {
        gender: req.body.gender,
        unlockedColors: [],
      }, req.body.colors);

      // Check body validity
      checkBody(authed, req.body.gender, req.body.body);

      // Check name for banned words
      const banned: { count: bigint }[] = await traced('brutes.create.checkBannedWords', () => prisma.$queryRaw`SELECT COUNT(*) FROM "BannedWord" WHERE ${req.body.name.toLowerCase()} LIKE CONCAT('%', word, '%')`);

      if (typeof banned?.[0]?.count !== 'bigint') {
        throw new Error('Error while checking banned words');
      }

      if (banned[0].count > 0) {
        throw new LimitError(translate('nameContainsBannedWord', authed));
      }

      // No creation for started events
      const { eventId } = req.body;

      if (eventId) {
        if (!isUuid(eventId)) {
          throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
        }

        const event = await traced('brutes.create.findEvent', () => prisma.event.findFirst({
          where: { id: eventId },
          select: { status: true },
        }));

        if (!event) {
          throw new NotFoundError(translate('eventNotFound', authed));
        }

        if (event.status !== EventStatus.starting) {
          throw new LimitError(translate('eventAlreadyStarted', authed));
        }
      }

      const startingStats = getRandomStartingStats();
      const bruteStats = getBruteToSave(createRandomBruteStats(startingStats));

      const result = await prisma.$transaction(async (tx) => {
        await lockBruteSlots(tx, authed.id);

        // Get user
        const user = await traced('brutes.create.findUser', () => tx.user.findFirst({
          where: { id: authed.id },
          select: {
            id: true,
            gold: true,
            bruteLimit: true,
            brutes: {
              where: { deletedAt: null },
              select: {
                id: true,
                eventId: true,
              },
            },
          },
        }));

        if (!user) {
          throw new Error(translate('userNotFound', authed));
        }

        // Only one brute per event
        if (eventId && user.brutes.some((b) => b.eventId === eventId)) {
          throw new LimitError(translate('oneBrutePerEvent', authed));
        }

        let goldLost = 0;
        let newLimit = user.bruteLimit;

        // Refuse if user has too many brutes and not enough gold
        if (user.brutes.length >= user.bruteLimit) {
          const gold = getGoldNeededForNewBrute(user);

          if (user.gold < gold) {
            throw new LimitError(translate('bruteLimitReached', authed, { gold }));
          }

          // Charge the slot and increase the limit in the same transaction.
          await traced('brutes.create.updateUser', () => tx.user.update({
            where: { id: user.id },
            data: {
              gold: { decrement: gold },
              bruteLimit: { increment: 1 },
            },
            select: { id: true },
          }));

          goldLost = gold;
          newLimit += 1;
        }

        const masterName = req.body.master;

        const master = masterName ? await traced('brutes.create.findMaster', () => tx.brute.findFirst({
          where: {
            nameLower: masterName.toLowerCase(),
            deletedAt: null,
            userId: {
              not: user.id,
            },
          },
          select: { id: true },
        })) : undefined;

        // Create brute
        const brute = await traced('brutes.create.createBrute', () => tx.brute.create({
          data: {
            name: req.body.name,
            ...bruteStats,
            id: undefined,
            gender: req.body.gender,
            user: { connect: { id: user.id } },
            body: req.body.body,
            colors: req.body.colors,
            master: master ? { connect: { id: master.id } } : undefined,
            event: eventId ? { connect: { id: eventId } } : undefined,
          },
        }));

        // Store starting stats
        await traced('brutes.create.createBruteStartingStats', () => tx.bruteStartingStats.create({
          data: {
            bruteId: brute.id,
            hp: startingStats.hp,
            strength: startingStats.strength,
            agility: startingStats.agility,
            speed: startingStats.speed,
          },
          select: { id: true },
        }));

        // Get first bonus type
        let firstBonusType: DestinyChoiceType;

        if (brute.skills.length) {
          firstBonusType = DestinyChoiceType.skill;
        } else if (brute.weapons.length) {
          firstBonusType = DestinyChoiceType.weapon;
        } else {
          firstBonusType = DestinyChoiceType.pet;
        }

        // Store first bonus
        const destinyChoice = await traced('brutes.create.createDestinyChoice', () => tx.destinyChoice.create({
          data: {
            type: firstBonusType,
            pet: firstBonusType === DestinyChoiceType.pet
              ? brute.pets[0] : undefined,
            skill: firstBonusType === DestinyChoiceType.skill
              ? brute.skills[0] : undefined,
            weapon: firstBonusType === DestinyChoiceType.weapon
              ? brute.weapons[0] : undefined,
            bruteId: brute.id,
            path: [],
          },
        }));

        // Update master's pupils count
        if (master) {
          await traced('brutes.create.updateMaster', () => tx.brute.update({
            where: { id: master.id },
            data: { pupilsCount: { increment: 1 } },
            select: { id: true },
          }));

          // Add log
          await traced('brutes.create.createLog', () => tx.log.create({
            data: {
              currentBrute: { connect: { id: master.id } },
              type: LogType.child,
              brute: brute.name,
            },
            select: { id: true },
          }));
        }

        // Update achievements
        await checkLevelUpAchievements(tx, brute, destinyChoice);

        const logs: Prisma.UserLogUncheckedCreateInput[] = [{
          type: UserLogType.CREATE_BRUTE,
          userId: user.id,
          bruteId: brute.id,
        }];

        if (goldLost > 0) {
          logs.unshift({
            type: UserLogType.GOLD_LOSS,
            userId: user.id,
            gold: goldLost,
          });
        }

        await traced('brutes.create.createUserLogs', () => tx.userLog.createMany({ data: logs }));

        return {
          brute,
          goldLost,
          newLimit,
        };
      }).catch((error: unknown) => {
        if (isBruteNameCollision(error)) {
          throw new LimitError(translate('nameAlreadyTaken', authed));
        }

        throw error;
      });

      res.send(result);
    } catch (error) {
      sendError(res, error);
    }
  },
  getLevelUpChoices: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<BrutesGetLevelUpChoicesResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req);

      // Get brute
      const brute = await traced('brutes.getLevelUpChoices.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        select: {
          id: true,
          level: true,
          xp: true,
          destinyPath: true,
          pets: true,
          skills: true,
          weapons: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      if (!canLevelUp(brute)) {
        throw new LimitError(translate('bruteCannotLevelUp', authed));
      }

      const firstChoicePath = [...brute.destinyPath, DestinyChoiceSide.LEFT];
      const secondChoicePath = [...brute.destinyPath, DestinyChoiceSide.RIGHT];

      // Get destiny choices
      let firstDestinyChoice = await traced('brutes.getLevelUpChoices.findFirstDestinyChoice', () => prisma.destinyChoice.findFirst({
        where: {
          bruteId: brute.id,
          path: { equals: firstChoicePath },
        },
      }));

      let secondDestinyChoice = await traced('brutes.getLevelUpChoices.findSecondDestinyChoice', () => prisma.destinyChoice.findFirst({
        where: {
          bruteId: brute.id,
          path: { equals: secondChoicePath },
        },
      }));

      if (!firstDestinyChoice || !secondDestinyChoice) {
        const newChoices = getLevelUpChoices(brute);

        // Create destiny choices
        const newFirstDestinyChoice = await traced('brutes.getLevelUpChoices.createFirstDestinyChoice', () => prisma.destinyChoice.create({
          data: {
            ...newChoices[0],
            path: firstChoicePath,
            brute: { connect: { id: brute.id } },
          },
        }));

        firstDestinyChoice = newFirstDestinyChoice;

        const newSecondDestinyChoice = await traced('brutes.getLevelUpChoices.createSecondDestinyChoice', () => prisma.destinyChoice.create({
          data: {
            ...newChoices[1],
            path: secondChoicePath,
            brute: { connect: { id: brute.id } },
          },
        }));

        secondDestinyChoice = newSecondDestinyChoice;
      }

      res.send({
        choices: [firstDestinyChoice, secondDestinyChoice],
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  levelUp: (prisma: PrismaClient) => async (
    req: Request<{ name: string }, unknown, { choice: DestinyChoiceSide }>,
    res: Response<Brute>,
  ) => {
    try {
      const authed = await auth(prisma, req);

      // Get brute
      const brute = await traced('brutes.levelUp.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        select: {
          id: true,
          level: true,
          xp: true,
          destinyPath: true,
          skills: true,
          hpStat: true,
          strengthStat: true,
          agilityStat: true,
          speedStat: true,
          hpModifier: true,
          strengthModifier: true,
          agilityModifier: true,
          speedModifier: true,
          hpValue: true,
          strengthValue: true,
          agilityValue: true,
          speedValue: true,
          pets: true,
          weapons: true,
          clanId: true,
          ranking: true,
          ascensions: true,
          lastFight: true,
          fightsLeft: true,
          eventId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      // Check event max level
      const { eventId } = brute;

      if (eventId) {
        const event = await traced('brutes.levelUp.findEvent', () => prisma.event.findFirst({
          where: { id: eventId },
          select: { maxLevel: true },
        }));

        if (!event) {
          throw new NotFoundError(translate('eventNotFound', authed));
        }

        if (brute.level >= event.maxLevel) {
          throw new LimitError(translate('eventMaxLevelReached', authed));
        }
      }

      const xpNeeded = getXPNeeded(brute.level + 1);

      // Check if brute has enough XP
      if (brute.xp < xpNeeded) {
        throw new LimitError(translate('notEnoughXP', authed));
      }

      // Get destiny choice
      const destinyChoices = await traced('brutes.levelUp.findDestinyChoice', () => prisma.destinyChoice.findMany({
        where: {
          bruteId: brute.id,
          OR: [
            { path: { equals: [...brute.destinyPath, DestinyChoiceSide.LEFT] } },
            { path: { equals: [...brute.destinyPath, DestinyChoiceSide.RIGHT] } },
          ],
        },
      }));

      const destinyChoice = destinyChoices.find(
        (dc) => dc.path[dc.path.length - 1] === req.body.choice,
      );

      if (!destinyChoice) {
        throw new NotFoundError(translate('destinyChoiceNotFound', authed));
      }

      // Check if the destiny choice is maxed
      const bruteSkills = getTieredSkills(brute, {});
      const bruteWeapons = getTieredWeapons(brute, {});
      const brutePets = getTieredPets(brute);

      if ((destinyChoice.type === 'skill' && destinyChoice.skill && (bruteSkills[destinyChoice.skill] ?? 0) >= 3)
        || (destinyChoice.type === 'weapon' && destinyChoice.weapon && (bruteWeapons[destinyChoice.weapon] ?? 0) >= 3)
        || (destinyChoice.type === 'pet' && destinyChoice.pet && (brutePets[destinyChoice.pet] ?? 0) >= pets[destinyChoice.pet].hp.length)) {
        throw new LimitError(translate('maxTierReached', authed));
      }

      // Update brute data
      const updatedBruteData = updateBruteData(brute, destinyChoice);

      const oldBrute = {
        ...brute,
        destinyPath: [...brute.destinyPath],
        pets: [...brute.pets],
        skills: [...brute.skills],
        weapons: [...brute.weapons],
      };

      // Refetch brute XP
      const freshBrute = await traced('brutes.levelUp.findFreshBrute', () => prisma.brute.findFirst({
        where: {
          id: brute.id,
        },
        select: { xp: true },
      }));

      if (!freshBrute) {
        throw new Error(translate('bruteNotFound', authed));
      }

      if (freshBrute.xp !== brute.xp) {
        throw new LimitError(translate('slowDown', authed));
      }

      // Update brute
      const updatedBrute = await traced('brutes.levelUp.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          ...updatedBruteData,
          destinyPath: { push: req.body.choice },
          xp: freshBrute.xp - xpNeeded,
        },
      }));

      increaseLevelUpStats({
        prisma,
        user: authed,
        brute,
        choices: destinyChoices,
        chosenId: destinyChoice.id,
      });

      try {
        // Check level up achievements
        await checkLevelUpAchievements(prisma, updatedBrute, destinyChoice, oldBrute);
      } catch (error) {
        LOGGER.log(`Error while checking level up achievements for brute ${updatedBrute.name} with destiny choice ${JSON.stringify(destinyChoice)}`);
        LOGGER.error(error);
      }

      // Get new opponents
      let opponents = await getOpponents(prisma, updatedBrute);

      // Generate bots if no opponents found
      if (opponents.length === 0) {
        LOGGER.log(`No opponents found for brute ${updatedBrute.name} (level ${updatedBrute.level}). Generating bots...`);

        for (const levelOffset of [-2, -1, 0, 1, 2]) {
          await createBot(prisma, updatedBrute.level + levelOffset);
        }

        opponents = await getOpponents(prisma, updatedBrute);
      }

      // Save opponents
      await traced('brutes.levelUp.updateOpponents', () => prisma.brute.update({
        where: {
          id: updatedBrute.id,
        },
        data: {
          opponents: {
            set: opponents.map((o) => ({
              id: o.id,
            })),
          },
          // Update opponentsGeneratedAt
          opponentsGeneratedAt: new Date(),
        },
        select: { id: true },
      }));

      // Add log
      await traced('brutes.levelUp.createLog', () => prisma.log.create({
        data: {
          currentBrute: { connect: { id: updatedBrute.id } },
          type: LogType.up,
          destinyChoice: { connect: { id: destinyChoice.id } },
          level: updatedBrute.level,
        },
        select: { id: true },
      }));

      const { masterId } = updatedBrute;

      if (masterId) {
        // Add log to master
        await traced('brutes.levelUp.createMasterLog', () => prisma.log.create({
          data: {
            currentBrute: { connect: { id: masterId } },
            type: LogType.childup,
            brute: updatedBrute.name,
          },
          select: { id: true },
        }));
      }

      // Update clan points
      if (brute.clanId) {
        await updateClanPoints(prisma, brute.clanId, 'add', updatedBrute, oldBrute);
      }

      res.send(updatedBrute);
    } catch (error) {
      sendError(res, error);
    }
  },
  getOpponents: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<BrutesGetOpponentsResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      // Get brute
      const brute = await traced('brutes.getOpponents.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          name: true,
          level: true,
          opponentsGeneratedAt: true,
          opponents: {
            select: {
              id: true,
              xp: true,
              name: true,
              ranking: true,
              level: true,
              pupilsCount: true,
              gender: true,
              hpStat: true,
              hpModifier: true,
              hpValue: true,
              strengthStat: true,
              strengthModifier: true,
              strengthValue: true,
              speedStat: true,
              speedModifier: true,
              speedValue: true,
              agilityStat: true,
              agilityModifier: true,
              agilityValue: true,
              deletedAt: true,
              body: true,
              colors: true,
              skills: true,
              weapons: true,
              pets: true,
              eventId: true,
            },
            orderBy: {
              name: 'asc',
            },
          },
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Handle deleted opponents
      let opponents = brute.opponents.filter((o) => o.deletedAt === null);

      // If never generated today or not enough opponents, reset opponents
      if (!brute.opponentsGeneratedAt || dayjs.utc(brute.opponentsGeneratedAt).isBefore(dayjs.utc().startOf('day')) || opponents.length < ARENA_OPPONENTS_COUNT) {
        // Get opponents
        opponents = await getOpponents(prisma, brute);

        // Save opponents
        await traced('brutes.getOpponents.updateBrute', () => prisma.brute.update({
          where: {
            id: brute.id,
          },
          data: {
            opponents: {
              set: opponents.map((o) => ({
                id: o.id,
              })),
            },
            // Update opponentsGeneratedAt
            opponentsGeneratedAt: new Date(),
          },
          select: { id: true },
        }));
      }

      res.send(opponents);
    } catch (error) {
      sendError(res, error);
    }
  },
  sacrifice: (prisma: PrismaClient) => async (req: Request, res: Response) => {
    try {
      const authed = await auth(prisma, req);
      const nameLower = req.params.name?.toLowerCase();

      if (!nameLower) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      const liveBrute = {
        nameLower,
        deletedAt: null,
        userId: authed.id,
      };

      // Resolve the ID before waiting for the account lock. A recreated brute can reuse this name.
      const target = await traced('brutes.sacrifice.findBrute', () => prisma.brute.findFirst({
        where: liveBrute,
        select: { id: true },
      }));

      if (!target) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      const gold = await prisma.$transaction(async (tx) => {
        await lockBruteSlots(tx, authed.id);

        const [brute] = await traced('brutes.sacrifice.claimBrute', () => tx.brute.updateManyAndReturn({
          where: {
            ...liveBrute,
            id: target.id,
          },
          data: { deletedAt: new Date() },
          select: {
            id: true,
            name: true,
            createdAt: true,
            masterId: true,
            clanId: true,
            level: true,
            ranking: true,
            ascensions: true,
            eventId: true,
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', authed));
        }

        if (dayjs.utc().isSame(dayjs.utc(brute.createdAt), 'day')) {
          throw new ForbiddenError(translate('cannotSacrificeSameDay', authed));
        }

        const isClanMaster = await traced('brutes.sacrifice.isClanMaster', () => tx.clan.count({
          where: {
            masterId: brute.id,
            deletedAt: null,
          },
        }));

        if (isClanMaster) {
          throw new ForbiddenError(translate('cannotSacrificeClanMaster', authed));
        }

        const reward = getBruteGoldValue(brute);

        await traced('brutes.sacrifice.addGold', () => tx.user.update({
          where: { id: authed.id },
          data: {
            gold: { increment: reward },
          },
          select: { id: true },
        }));

        // Decrease master's pupils count
        const { masterId } = brute;

        if (masterId) {
          await traced('brutes.sacrifice.decreasePupilsCount', () => tx.brute.update({
            where: { id: masterId },
            data: {
              pupilsCount: { decrement: 1 },
            },
            select: { id: true },
          }));
        }

        // Remove pupils master
        await traced('brutes.sacrifice.removePupilsMaster', () => tx.brute.updateMany({
          where: { masterId: brute.id },
          data: {
            masterId: null,
          },
        }));

        // Clear the deleted brute's clan, followers, and war assignments.
        await traced('brutes.sacrifice.detachBrute', () => tx.brute.update({
          where: { id: brute.id },
          data: {
            clanId: null,
            clanRoleId: null,
            favorite: false,
            // Delete join request
            wantToJoinClanId: null,
            // Remove from followed brutes
            followers: {
              set: [],
            },
            // Remove from clan war fighters
            inClanWarDefenderFighters: {
              set: [],
            },
            inClanWarAttackerFighters: {
              set: [],
            },
          },
          select: { id: true },
        }));

        // Update clan points
        if (brute.clanId) {
          await updateClanPoints(tx, brute.clanId, 'remove', brute);
        }

        // Achievement
        await increaseAchievement(tx, authed.id, null, 'sacrifice');

        await traced('brutes.sacrifice.createUserLogs', () => tx.userLog.createMany({
          data: [
            {
              type: UserLogType.GOLD_WIN,
              userId: authed.id,
              gold: reward,
            },
            {
              type: UserLogType.SACRIFICE_BRUTE,
              userId: authed.id,
              bruteId: brute.id,
              oldName: brute.name,
            },
          ],
        }));

        return reward;
      });

      res.send({ gold });
    } catch (error) {
      sendError(res, error);
    }
  },
  getForRank: (prisma: PrismaClient) => async (
    req: Request<BrutesGetForRankRequest, unknown, never>,
    res: Response<BrutesGetForRankResponse>,
  ) => {
    try {
      if (!req.params.name) {
        throw new ExpectedError('Missing name');
      }

      let rank: number;

      if (Number.isNaN(+req.params.rank)) {
        throw new ExpectedError(translate('invalidParameters'));
      } else {
        rank = +req.params.rank;
      }

      // Get top 15 and total from cache (calculated daily)
      const { brutes: topBrutes, total } = await getTop15AndTotalForRank(prisma, rank);

      // Check if brute is in the top 15
      const bruteInTop = Boolean(topBrutes.find((b) => b.name === req.params.name));

      res.send({
        topBrutes,
        total,
        bruteInTop,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  getNeighborsForRank: (prisma: PrismaClient) => async (
    req: Request<BrutesGetNeighborsForRankRequest, unknown, never>,
    res: Response<BrutesGetNeighborsForRankResponse>,
  ) => {
    try {
      if (!req.params.name) {
        throw new ExpectedError('Missing name');
      }

      let rank: number;

      if (Number.isNaN(+req.params.rank)) {
        throw new ExpectedError(translate('invalidParameters'));
      } else {
        rank = +req.params.rank;
      }

      // Find the brute
      const bruteWithRanking = await traced('brutes.getNeighborsForRank.findCurrentBrute', () => prisma.bruteRanking.findFirst({
        where: {
          ranking: rank,
          brute: {
            nameLower: req.params.name?.toLowerCase(),
            deletedAt: null,
            userId: {
              not: null,
            },
          },
        },
        select: {
          position: true,
          brute: {
            select: {
              id: true,
              name: true,
              body: true,
              colors: true,
              gender: true,
              ranking: true,
              level: true,
              pupilsCount: true,
              ascensions: true,
              xp: true,
            },
          },
        },
      }));

      if (!bruteWithRanking) {
        throw new NotFoundError('Brute not found');
      }

      const { brute } = bruteWithRanking;
      const position = bruteWithRanking.position ?? 0;

      // The top 15 are displayed separately; never repeat them in nearby rows.
      if (position <= 15) {
        res.send({
          nearbyBrutes: [],
          position,
        });

        return;
      }

      // Get neighbors from BruteRanking

      const neighborPositions = [position - 2, position - 1, position + 1, position + 2]
        .filter((p) => p > 15);

      const neighbors = await traced('brutes.getNeighborsForRank.findNeighbors', () => prisma.bruteRanking.findMany({
        where: {
          ranking: rank,
          position: { in: neighborPositions },
        },
        select: {
          position: true,
          brute: {
            select: {
              id: true,
              name: true,
              body: true,
              colors: true,
              gender: true,
              ranking: true,
              level: true,
              pupilsCount: true,
              ascensions: true,
              xp: true,
            },
          },
        },
      }));

      const nearbyBrutes = [
        neighbors.find((n) => n.position === position - 2)?.brute,
        neighbors.find((n) => n.position === position - 1)?.brute,
        brute,
        neighbors.find((n) => n.position === position + 1)?.brute,
        neighbors.find((n) => n.position === position + 2)?.brute,
      ];

      res.send({
        nearbyBrutes: nearbyBrutes.filter((b): b is NonNullable<typeof b> => Boolean(b)),
        position,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  getRanking: (prisma: PrismaClient) => async (
    req: Request<{
      name?: string
    }, unknown, never>,
    res: Response<BrutesGetRankingResponse>,
  ) => {
    try {
      const { params: { name } } = req;

      if (!name) {
        throw new Error('Missing name');
      }

      // Get the brute ranking
      const brute = await traced('brutes.getRanking.findBruteRanking', () => prisma.brute.findFirst({
        where: {
          nameLower: name?.toLowerCase(),
          deletedAt: null,
        },
        select: {
          userId: true,
          bruteRanking: {
            select: {
              position: true,
            },
          },
        },
      }));

      // Don't rank bot brutes or newly created brutes
      if (!brute?.bruteRanking || !brute.userId) {
        res.send({
          ranking: 0,
        });

        return;
      }

      res.send({
        ranking: brute.bruteRanking.position ?? 0,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  exists: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<BrutesExistsResponse>,
  ) => {
    try {
      const { params: { name } } = req;

      if (!name) {
        throw new Error('Missing name');
      }

      const brute = await traced('brutes.exists.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: name.toLowerCase(),
          deletedAt: null,
        },
        select: { name: true },
      }));

      if (!brute) {
        res.send({
          exists: false,
        });

        return;
      }

      res.send({
        exists: true,
        name: brute.name,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  rankUp: (prisma: PrismaClient) => async (
    req: Request,
    res: Response,
  ) => {
    try {
      const { params: { name } } = req;

      const authed = await auth(prisma, req);

      if (!name) {
        throw new Error(translate('missingName', authed));
      }

      const userBrute = await traced('brutes.rankUp.findUserBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        select: {
          id: true,
          ranking: true,
          canRankUpSince: true,
          destinyPath: true,
          clanId: true,
          level: true,
          eventId: true,
          xp: true,
          ascensions: true,
          ascendedWeapons: true,
          ascendedSkills: true,
          ascendedPets: true,
        },
      }));

      if (!userBrute) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      if (!userBrute.canRankUpSince) {
        throw new LimitError(translate('bruteCannotRankUp', authed));
      }

      if (userBrute.ranking === 0) {
        throw new LimitError(translate('bruteAlreadyMaxRank', authed));
      }

      const brute = await resetBrute({
        prisma,
        brute: userBrute,
        free: true,
        rankUp: true,
      });

      // Achievement
      await increaseAchievement(prisma, authed.id, brute.id, `rankUp${brute.ranking as 10 | 9 | 8 | 7 | 6 | 5 | 4 | 3 | 2 | 1 | 0}`);

      // Add rank up log
      await traced('brutes.rankUp.createLog', () => prisma.log.create({
        data: {
          currentBruteId: brute.id,
          type: LogType.lvl,
          level: brute.ranking,
        },
        select: { id: true },
      }));

      // Update clan points
      if (userBrute.clanId) {
        await updateClanPoints(prisma, userBrute.clanId, 'add', brute, userBrute);
      }

      // Add 1x Customization token
      await traced('brutes.rankUp.addCustomizationToken', () => prisma.inventoryItem.upsert({
        where: {
          type_bruteId: {
            bruteId: brute.id,
            type: InventoryItemType.customizationToken,
          },
        },
        create: {
          bruteId: brute.id,
          type: InventoryItemType.customizationToken,
          count: 1,
        },
        update: {
          count: { increment: 1 },
        },
        select: { id: true },
      }));

      // Send notification
      DISCORD().sendRankUpNotification({
        name: brute.name,
        ranking: brute.ranking,
        level: userBrute.level,
      });

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  ascend: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName, unknown, {
      data: {
        weapon?: WeaponName,
        skill?: SkillName,
        pet?: PetName
      }
    }>,
    res: Response,
  ) => {
    try {
      const { name } = req.params;

      const authed = await auth(prisma, req);

      if (!req.body?.data) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      const {
        data: {
          weapon, skill, pet,
        },
      } = req.body;

      if (!name) {
        throw new InvalidAPIUseError(authed, translate('missingName', authed));
      }

      if (!weapon && !skill && !pet) {
        throw new InvalidAPIUseError(authed, translate('missingChoice', authed));
      }

      if ((weapon && skill) || (weapon && pet) || (skill && pet)) {
        throw new InvalidAPIUseError(authed, translate('multipleChoices', authed));
      }

      const isWeapon = Object.values(WeaponName).includes(weapon as WeaponName);
      const isSkill = Object.values(SkillName).includes(skill as SkillName);
      const isPet = Object.values(PetName).includes(pet as PetName);

      if (!isWeapon && !isSkill && !isPet) {
        throw new Error('Wrong choice type');
      }

      const userBrute = await traced('brutes.ascend.findUserBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        select: {
          id: true,
          ranking: true,
          canRankUpSince: true,
          destinyPath: true,
          clanId: true,
          level: true,
          eventId: true,
          xp: true,
          weapons: true,
          skills: true,
          pets: true,
          ascensions: true,
          ascendedWeapons: true,
          ascendedSkills: true,
          ascendedPets: true,
          destinyChoices: true,
        },
      }));

      if (!userBrute) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      if (!userBrute.canRankUpSince) {
        throw new LimitError(translate('bruteCannotRankUp', authed));
      }

      if (userBrute.ranking !== 0) {
        throw new LimitError(translate('bruteNotMaxRank', authed));
      }

      if (isWeapon) {
        if (!userBrute.weapons.includes(weapon as WeaponName)) {
          throw new MissingElementError(translate('bruteMissingWeapon', authed));
        }
      }

      if (isSkill) {
        if (!userBrute.skills.includes(skill as SkillName)) {
          throw new MissingElementError(translate('bruteMissingSkill', authed));
        }
      }

      if (isPet) {
        if (!userBrute.pets.includes(pet as PetName)) {
          throw new MissingElementError(translate('bruteMissingPet', authed));
        }

        if (pet === PetName.dog2 && !userBrute.ascendedPets.includes(PetName.dog1)) {
          throw new MissingElementError(translate('bruteMissingPet', authed));
        }

        if (pet === PetName.dog3 && !userBrute.ascendedPets.includes(PetName.dog2)) {
          throw new MissingElementError(translate('bruteMissingPet', authed));
        }
      }

      const brute = await resetBrute({
        prisma,
        brute: userBrute,
        free: true,
        ascended: {
          weapon,
          skill,
          pet,
        },
      });

      // Achievement
      await increaseAchievement(prisma, authed.id, brute.id, 'ascend');

      // Add ascend log
      await traced('brutes.ascend.createLog', () => prisma.log.create({
        data: {
          currentBruteId: brute.id,
          type: LogType.ascend,
          level: brute.ascensions,
        },
        select: { id: true },
      }));

      // Update clan points
      if (userBrute.clanId) {
        await updateClanPoints(prisma, userBrute.clanId, 'add', brute, userBrute);
      }

      // Send notification
      DISCORD().sendAscendNotification({
        name: brute.name,
      }, brute.ascensions);

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  getDestiny: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<BrutesGetDestinyResponse>,
  ) => {
    try {
      const { params: { name } } = req;

      if (!name) {
        throw new MissingElementError('Missing name');
      }

      const brute = await traced('brutes.getDestiny.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: name?.toLowerCase(),
          deletedAt: null,
        },
      }));

      if (!brute) {
        throw new NotFoundError('Brute not found');
      }

      if (!brute.userId) {
        throw new LimitError('Bot brutes have no destiny');
      }

      const destinyChoices = await traced('brutes.getDestiny.findDestinyChoices', () => prisma.destinyChoice.findMany({
        where: { bruteId: brute.id },
      }));

      const destinyChoicesWithStringPath = destinyChoices.map((choice) => ({
        ...choice,
        path: choice.path.map((side) => (side === DestinyChoiceSide.LEFT ? 'L' : 'R')).join(''),
      }));

      const bruteDestinyPath = brute.destinyPath.map((side) => (side === DestinyChoiceSide.LEFT ? 'L' : 'R')).join('');

      // Get Destiny tree
      const getBranchRecursive = (
        path: string,
        level: number,
      ): DestinyBranch | null => {
        const destinyChoice = destinyChoicesWithStringPath.find((c) => c.path === path);

        if (!destinyChoice) {
          return null;
        }

        const branch: DestinyBranch = {
          ...destinyChoice,
          level,
          current: bruteDestinyPath.startsWith(path),
          [DestinyChoiceSide.LEFT]: getBranchRecursive(
            `${path}L`,
            level + 1,
          ),
          [DestinyChoiceSide.RIGHT]: getBranchRecursive(
            `${path}R`,
            level + 1,
          ),
        };

        return branch;
      };

      // Create Destiny tree
      const firstBonus = destinyChoices.find((c) => c.path.length === 0);

      if (!firstBonus) {
        throw new Error('Brute has no first bonus');
      }

      const destinyTree: DestinyBranch = {
        ...firstBonus,
        path: firstBonus.path.join(''),
        level: 1,
        current: true,
        [DestinyChoiceSide.LEFT]: getBranchRecursive(
          'L',
          2,
        ),
        [DestinyChoiceSide.RIGHT]: getBranchRecursive(
          'R',
          2,
        ),
      };

      res.send(destinyTree);
    } catch (error) {
      sendError(res, error);
    }
  },
  getFightsLeft: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<BrutesGetFightsLeftResponse>,
  ) => {
    try {
      const { params: { name } } = req;

      if (!name) {
        throw new MissingElementError('Missing name');
      }

      const brute = await traced('brutes.getFightsLeft.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: name?.toLowerCase(),
          deletedAt: null,
        },
        select: {
          id: true,
          fightsLeft: true,
          lastFight: true,
          skills: true,
          eventId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError('Brute not found');
      }

      // Get current modifiers
      const modifiers = await ServerState.getModifiers(prisma);

      const fightsLeft = getFightsLeft({
        ...brute,
        skills: getTieredSkills(brute, modifiers),
      });

      res.send({
        fightsLeft,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  grantXP: (prisma: PrismaClient) => async (
    req: Request<{ id: string }, unknown, { targetLevel: number }>,
    res: Response<{ xp: number; addedXP: number }>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const brute = await traced('brutes.grantXP.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.params.id,
          deletedAt: null,
        },
        select: {
          id: true,
          level: true,
          xp: true,
        },
      }));

      if (!brute) {
        throw new Error('Brute not found');
      }

      const xp = getXPForTargetLevel(brute, req.body.targetLevel);

      // Do not overwrite a concurrent fight reward, level-up, or admin edit.
      const result = await traced('brutes.grantXP.updateBrute', () => prisma.brute.updateMany({
        where: {
          id: brute.id,
          level: brute.level,
          xp: brute.xp,
          deletedAt: null,
        },
        data: { xp },
      }));

      if (!result.count) {
        throw new Error('Brute changed. Reload the brute and retry.');
      }

      res.send({
        xp,
        addedXP: xp - brute.xp,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  adminUpdate: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName, unknown, Prisma.BruteUncheckedUpdateInput>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      const { params: { name } } = req;

      if (!name) {
        throw new Error(translate('missingName', user));
      }

      const brute = await traced('brutes.adminUpdate.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: name?.toLowerCase(),
          deletedAt: null,
        },
      }));

      if (!brute) {
        throw new Error(translate('bruteNotFound', user));
      }

      // Update the brute
      await traced('brutes.adminUpdate.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          ...req.body,
          // PostgreSQL derives this from name.
          nameLower: undefined,
        },
        select: { id: true },
      }));

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  restore: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response<BruteRestoreResponse>,
  ) => {
    try {
      const { params: { id } } = req;

      const user = await auth(prisma, req, { admin: true });

      if (!id) {
        throw new InvalidAPIUseError(user, translate('noIDProvided', user));
      }

      for (let attempt = 0; ; attempt++) {
        try {
          await prisma.$transaction(async (tx) => {
            const deletedBrute = {
              id,
              deletedAt: { not: null },
            };

            const brute = await traced('brutes.restore.findBrute', () => tx.brute.findFirst({
              where: deletedBrute,
              select: {
                name: true,
                userId: true,
              },
            }));

            if (!brute) {
              throw new NotFoundError(translate('bruteNotFoundOrNotDeleted', user));
            }

            // Admin restores can exceed capacity, but must be visible to subsequent slot checks.
            if (brute.userId) {
              await lockBruteSlots(tx, brute.userId);
            }

            let restoredName: string | undefined;

            if (attempt === 1) {
              restoredName = `${brute.name}_restored`;
            } else if (attempt > 1) {
              restoredName = `${brute.name}_restored_${attempt}`;
            }

            const { count } = await traced('brutes.restore.updateBrute', () => tx.brute.updateMany({
              where: deletedBrute,
              data: {
                name: restoredName,
                deletedAt: null,
              },
            }));

            if (!count) {
              throw new NotFoundError(translate('bruteNotFoundOrNotDeleted', user));
            }

            if (restoredName) {
              await traced('brutes.restore.upsertInventoryItem', () => tx.inventoryItem.upsert({
                where: {
                  type_bruteId: {
                    type: InventoryItemType.nameChange,
                    bruteId: id,
                  },
                },
                create: {
                  type: InventoryItemType.nameChange,
                  count: 1,
                  bruteId: id,
                },
                update: {
                  count: { increment: 1 },
                },
              }));
            }
          });

          break;
        } catch (error) {
          if (!isBruteNameCollision(error)) {
            throw error;
          }

          if (attempt >= 9) {
            throw new LimitError(translate('nameAlreadyTaken', user));
          }
        }
      }

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  toggleFavorite: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName>,
    res: Response,
  ) => {
    try {
      const { params: { name } } = req;

      const authed = await auth(prisma, req);

      if (!name) {
        throw new Error(translate('missingName', authed));
      }

      const user = await traced('brutes.toggleFavorite.findUser', () => prisma.user.findFirst({
        where: { id: authed.id },
        select: {
          id: true,
          brutes: {
            where: { deletedAt: null },
            select: {
              id: true,
              name: true,
              favorite: true,
            },
          },
        },
      }));

      if (!user) {
        throw new Error(translate('userNotFound', authed));
      }

      const brute = user.brutes.find((b) => b.name === name);

      if (!brute) {
        throw new Error(translate('bruteNotFound', authed));
      }

      // Abort if limit reached
      const favoritesCount = user.brutes.filter((b) => b.favorite).length;

      if (!brute.favorite && favoritesCount >= MAX_FAVORITE_BRUTES) {
        throw new LimitError(translate('favoriteLimitReached', authed));
      }

      // Toggle favorite
      await traced('brutes.toggleFavorite.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          favorite: !brute.favorite,
        },
        select: { id: true },
      }));

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  reset: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName>,
    res: Response<BruteResetResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req);

      // Get brute
      const brute = await traced('brutes.reset.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        include: {
          user: {
            select: {
              gold: true,
            },
          },
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      // Check if user has enough gold
      if (!brute.user || (
        (!brute.eventId || brute.resets >= EventFreeResets)
        && brute.user.gold < RESET_PRICE
      )) {
        throw new LimitError(translate('notEnoughGold', authed));
      }

      const updatedBrute = await resetBrute({
        prisma,
        brute,
        user: authed,
        free: !!brute.eventId && brute.resets < EventFreeResets,
      });

      // Update clan points
      if (brute.clanId) {
        await updateClanPoints(prisma, brute.clanId, 'add', updatedBrute, brute);
      }

      res.send(updatedBrute);
    } catch (error) {
      sendError(res, error);
    }
  },
  resetVisuals: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName, unknown, BruteResetVisualsRequest>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      // Check if user owns the brute
      const brute = await traced('brutes.resetVisuals.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          gender: true,
          unlockedColors: {
            select: {
              bodyPart: true,
              colors: true,
            },
          },
        },
      }));

      if (!brute) {
        throw new Error(translate('bruteNotFound', user));
      }

      // Check if brute can change visuals
      const inventory = await traced('brutes.resetVisuals.findInventory', () => prisma.inventoryItem.findUnique({
        where: {
          type_bruteId: {
            bruteId: brute.id,
            type: InventoryItemType.visualReset,
          },
        },
      }));

      if (!inventory) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      // Check colors validity
      checkColors(user, brute, req.body.colors);

      // Check body validity
      checkBody(user, brute.gender, req.body.body);

      // Update the brute body and colors
      await traced('brutes.resetVisuals.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          body: req.body.body,
          colors: req.body.colors,
        },
      }));

      // Update the brute inventory
      if (inventory.count === 1) {
        await traced('brutes.resetVisuals.deleteInventoryItem', () => prisma.inventoryItem.delete({
          where: {
            type_bruteId: {
              bruteId: brute.id,
              type: InventoryItemType.visualReset,
            },
          },
        }));
      } else {
        await traced('brutes.resetVisuals.updateInventoryItem', () => prisma.inventoryItem.update({
          where: {
            type_bruteId: {
              bruteId: brute.id,
              type: InventoryItemType.visualReset,
            },
          },
          data: {
            count: {
              decrement: 1,
            },
          },
          select: { id: true },
        }));
      }

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  unlockColor: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName, unknown, BruteUnlockColorRequest>,
    res: Response<BruteUnlockColorResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!isHexColor(req.body.color)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      if (!colorableBodyParts.includes(req.body.bodyPart)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Check if user owns the brute
      const brute = await traced('brutes.unlockColor.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          gender: true,
          colors: true,
          unlockedColors: {
            select: {
              bodyPart: true,
              colors: true,
            },
          },
        },
      }));

      if (!brute) {
        throw new ExpectedError(translate('bruteNotFound', user));
      }

      // Check if brute can unlock colors
      const inventory = await traced('brutes.unlockColor.findInventory', () => prisma.inventoryItem.findUnique({
        where: {
          type_bruteId: {
            bruteId: brute.id,
            type: InventoryItemType.customizationToken,
          },
        },
      }));

      if (!inventory?.count) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      // Check if color is already unlocked
      const alreadyUnlocked = brute.unlockedColors.some((uc) => uc.bodyPart === req.body.bodyPart
        && uc.colors.includes(req.body.color));

      if (alreadyUnlocked) {
        throw new ExpectedError(translate('colorAlreadyUnlocked', user));
      }

      // Unlock the color for the brute
      await traced('brutes.unlockColor', () => prisma.unlockedColors.upsert({
        where: {
          bruteId_bodyPart: {
            bruteId: brute.id,
            bodyPart: req.body.bodyPart,
          },
        },
        update: {
          colors: {
            push: req.body.color,
          },
        },
        create: {
          bruteId: brute.id,
          bodyPart: req.body.bodyPart,
          colors: [req.body.color],
        },
        select: { colors: true },
      }));

      // Update the brute colors
      const newColorString = generateColorString({
        ...readColorString(brute.gender, brute.colors),
        [req.body.bodyPart]: req.body.color,
      });

      await traced('brutes.unlockColor.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          colors: newColorString,
        },
      }));

      // Update the brute inventory
      if (inventory.count === 1) {
        await traced('brutes.unlockColor.deleteInventoryItem', () => prisma.inventoryItem.delete({
          where: {
            type_bruteId: {
              bruteId: brute.id,
              type: InventoryItemType.customizationToken,
            },
          },
        }));
      } else {
        await traced('brutes.unlockColor.updateInventoryItem', () => prisma.inventoryItem.update({
          where: {
            type_bruteId: {
              bruteId: brute.id,
              type: InventoryItemType.customizationToken,
            },
          },
          data: {
            count: {
              decrement: 1,
            },
          },
          select: { id: true },
        }));
      }

      res.send({ colors: newColorString });
    } catch (error) {
      sendError(res, error);
    }
  },
  changeName: (prisma: PrismaClient) => async (
    req: Request<{ name: string, newName: string }>,
    res: Response,
  ) => {
    try {
      const { params: { name, newName } } = req;

      const authed = await auth(prisma, req);

      // Check name length
      if (!isNameValid(newName)) {
        throw new ExpectedError(translate('invalidName', authed));
      }

      // Check name for banned words
      const banned: { count: bigint }[] = await traced('brutes.changeName.checkBannedWords', () => prisma.$queryRaw`SELECT COUNT(*) FROM "BannedWord" WHERE ${newName.toLowerCase()} LIKE CONCAT('%', word, '%')`);

      if (typeof banned?.[0]?.count !== 'bigint') {
        throw new Error('Error while checking banned words');
      }

      if (banned[0].count > 0) {
        throw new ForbiddenError(translate('nameContainsBannedWord', authed));
      }

      // Check if name is available
      const existingBrute = await traced('brutes.changeName.checkNameAvailability', () => prisma.brute.findFirst({
        where: {
          nameLower: newName.toLowerCase(),
          deletedAt: null,
        },
        select: { id: true },
      }));

      if (existingBrute) {
        throw new ForbiddenError(translate('nameAlreadyTaken', authed));
      }

      const clearedName = await prisma.$transaction(async (tx) => {
        // Get brute
        const brute = await traced('brutes.changeName.findBrute', () => tx.brute.findFirst({
          where: {
            userId: authed.id,
            nameLower: name?.toLowerCase(),
            deletedAt: null,
          },
          select: {
            id: true,
            name: true,
            deletionReason: true,
            inventory: {
              where: {
                type: InventoryItemType.nameChange,
              },
              select: {
                count: true,
                id: true,
              },
            },
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', authed));
        }

        const nameChangeItem = brute.inventory[0];

        if (!nameChangeItem || nameChangeItem.count < 1) {
          throw new ExpectedError(translate('noNameChange', authed));
        }

        const data: Prisma.BruteUpdateManyMutationInput = {
          name: newName,
        };

        if (brute.deletionReason && [
          BruteDeletionReason.DUPLICATE_NAME,
          BruteDeletionReason.INNAPROPRIATE_NAME,
        ].includes(brute.deletionReason as BruteDeletionReason)) {
          data.deletionReason = null;
          data.willBeDeletedAt = null;
        }

        // Update brute name
        const { count: renamed } = await traced('brutes.changeName.updateBrute', () => tx.brute.updateMany({
          where: {
            id: brute.id,
            userId: authed.id,
            name: brute.name,
            deletedAt: null,
          },
          data,
        }));

        if (!renamed) {
          throw new NotFoundError(translate('bruteNotFound', authed));
        }

        const { count: used } = await traced('brutes.changeName.useNameChangeItem', () => tx.inventoryItem.updateMany({
          where: {
            id: nameChangeItem.id,
            count: { gt: 0 },
          },
          data: { count: { decrement: 1 } },
        }));

        if (!used) {
          throw new ExpectedError(translate('noNameChange', authed));
        }

        await traced('brutes.changeName.deleteEmptyInventoryItem', () => tx.inventoryItem.deleteMany({
          where: {
            id: nameChangeItem.id,
            count: 0,
          },
        }));

        await traced('brutes.changeName.createUserLog', () => tx.userLog.create({
          data: {
            type: UserLogType.RENAME_BRUTE,
            userId: authed.id,
            bruteId: brute.id,
            oldName: brute.name,
          },
          select: { id: true },
        }));

        return data.deletionReason === null ? brute.name : null;
      }).catch((error: unknown) => {
        if (isBruteNameCollision(error)) {
          throw new ForbiddenError(translate('nameAlreadyTaken', authed));
        }

        throw error;
      });

      if (clearedName) {
        LOGGER.log(`Brute ${clearedName} changed name to ${newName}`);
      }

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  getInventory: (prisma: PrismaClient) => async (
    req: Request<{ name: string }>,
    res: Response<BruteGetInventoryResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req);

      const brute = await traced('brutes.getInventory.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        select: {
          id: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', authed));
      }

      const inventory = await traced('brutes.getInventory.findInventory', () => prisma.inventoryItem.findMany({
        where: {
          OR: [
            { bruteId: brute.id },
            { userId: authed.id },
          ],
        },
      }));

      res.send(inventory);
    } catch (error) {
      sendError(res, error);
    }
  },
  giveItem: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { id: string, item: InventoryItemType }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      const brute = await traced('brutes.giveItem.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.body.id,
          deletedAt: null,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new Error(translate('bruteNotFound', user));
      }

      await traced('brutes.giveItem.upsertInventoryItem', () => prisma.inventoryItem.upsert({
        where: {
          type_bruteId: {
            type: req.body.item,
            bruteId: brute.id,
          },
        },
        create: {
          type: req.body.item,
          count: 1,
          bruteId: brute.id,
        },
        update: {
          count: {
            increment: 1,
          },
        },
      }));

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  getClanIdAsMaster: (prisma: PrismaClient) => async (
    req: Request<{ name: string }>,
    res: Response<BrutesGetClanIdAsMasterResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req);

      const brute = await traced('brutes.getClanIdAsMaster.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: authed.id,
        },
        select: {
          id: true,
          clanId: true,
          clan: {
            select: {
              masterId: true,
            },
          },
        },
      }));

      if (!brute) {
        res.send({ id: null });

        return;
      }

      const clanId = brute.clan?.masterId === brute.id ? brute.clanId : null;

      res.send({ id: clanId });
    } catch (error) {
      sendError(res, error);
    }
  },
  updateEventRoundWatched: (prisma: PrismaClient) => async (
    req: Request<{ name: string, fight: string }>,
    res: Response<BruteUpdateEventRoundWatchedResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.name) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      // Get brute
      const brute = await traced('brutes.updateEventRoundWatched.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
          eventId: { not: null },
        },
        select: {
          id: true,
          eventTournamentRoundWatched: true,
          eventTournamentWatchedDate: true,
          name: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Get fight
      const fight = await traced('brutes.updateEventRoundWatched.findFight', () => prisma.fight.findFirst({
        where: {
          id: req.params.fight,
        },
        select: {
          loser: true,
          tournamentStep: true,
        },
      }));

      if (!fight) {
        throw new NotFoundError(translate('fightNotFound', user));
      }

      const now = dayjs.utc();
      let roundWatched = fight.tournamentStep + 1;

      // Skip to last round if brute lost
      if (fight.loser === brute.name) {
        roundWatched = 999;
      }

      // Update brute watched tournament step
      await traced('brutes.updateEventRoundWatched.updateBrute', () => prisma.brute.update({
        where: {
          id: brute.id,
        },
        data: {
          eventTournamentRoundWatched: roundWatched,
          eventTournamentWatchedDate: now.toDate(),
        },
        select: { id: true },
      }));

      res.send({
        eventTournamentRoundWatched: roundWatched,
        eventTournamentWatchedDate: now.toDate(),
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  delete: (prisma: PrismaClient) => async (
    req: Request<BruteDeleteRequest>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      if (!isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Get brute
      const brute = await traced('brutes.delete.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.params.id,
          deletedAt: null,
        },
        select: {
          id: true,
          clanId: true,
          level: true,
          ranking: true,
          ascensions: true,
          masterOfClan: {
            select: {
              id: true,
            },
          },
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      await deleteBrutes(prisma, [brute], null);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  listBannedWords: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<BrutesListBannedWordsResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const bannedWords = await traced('brutes.listBannedWords.findBannedWords', () => prisma.bannedWord.findMany({
        select: {
          id: true,
          word: true,
        },
      }));

      res.send(bannedWords);
    } catch (error) {
      sendError(res, error);
    }
  },
  removeBannedWord: (prisma: PrismaClient) => async (
    req: Request<never, unknown, BrutesRemoveBannedWordRequest>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      if (!req.body.id) {
        throw new InvalidAPIUseError(user, 'Missing word');
      }

      await traced('brutes.removeBannedWord.deleteBannedWord', () => prisma.bannedWord.deleteMany({
        where: {
          id: req.body.id,
        },
      }));

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  addBannedWord: (prisma: PrismaClient) => async (
    req: Request<never, unknown, BrutesAddBannedWordRequest>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      if (!req.body.word) {
        throw new InvalidAPIUseError(user, 'Missing word');
      }


      // Delete banned words containing this word
      await traced('brutes.addBannedWord.deleteBannedWords', () => prisma.bannedWord.deleteMany({
        where: {
          word: {
            contains: req.body.word,
            mode: 'insensitive',
          },
        },
      }));

      await traced('brutes.addBannedWord.createBannedWord', () => prisma.bannedWord.create({
        data: {
          word: req.body.word,
        },
      }));

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  getPupils: (prisma: PrismaClient) => async (
    req: Request<ParamsWithBruteName>,
    res: Response<BrutesGetPupilsResponse>,
  ) => {
    try {
      const brute = await traced('brutes.getPupils.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
        },
        select: {
          id: true,
          pupils: {
            select: {
              id: true,
              name: true,
              gender: true,
              body: true,
              colors: true,
            },
            orderBy: [
              { ascensions: 'desc' },
              { ranking: 'asc' },
              { level: 'desc' },
              { xp: 'desc' },
              { name: 'asc' },
            ],
          },
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound'));
      }

      res.send(brute.pupils);
    } catch (error) {
      sendError(res, error);
    }
  },
};

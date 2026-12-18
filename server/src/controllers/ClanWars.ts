import {
  ClanWarCreateResponse, ClanWarGetAvailableFightersResponse, ClanWarGetHistoryResponse,
  ClanWarGetResponse, ClanWarGetUsedFightersResponse, ClanWarMaxParticipants, ExpectedError,
  FightGetResponse,
  ForbiddenError,
  hasPermission,
  InvalidAPIUseError,
  isUuid,
  LimitError,
  MissingElementError,
  NotFoundError,
} from '@labrute/core';
import {
  ClanPermission, ClanWarStatus, ClanWarType, PrismaClient,
} from '@labrute/prisma';
import type { Request, Response } from 'express';
import { auth } from '../utils/auth.js';
import { sendError } from '../utils/sendError.js';
import { translate } from '../utils/translate.js';
import { traced } from '../utils/trace.js';

export const ClanWars = {
  get: (prisma: PrismaClient) => async (
    req: Request<{ clan: string; war: string }>,
    res: Response<ClanWarGetResponse>,
  ) => {
    try {
      if (!req.params.clan
        || !req.params.war
        || !isUuid(req.params.clan)
        || !isUuid(req.params.war)) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      const war = await traced('clanWars.get.findWar', () => prisma.clanWar.findFirst({
        where: {
          id: req.params.war,
          OR: [
            { attackerId: req.params.clan },
            { defenderId: req.params.clan },
          ],
        },
        include: {
          attacker: {
            select: {
              id: true,
              name: true,
            },
          },
          defender: {
            select: {
              id: true,
              name: true,
            },
          },
          fights: {
            select: {
              id: true,
              date: true,
              winner: true,
              winnerId: true,
              brute1: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
            orderBy: { date: 'asc' },
          },
          fighters: {
            take: 1,
            orderBy: { day: 'desc' },
            include: {
              attackers: {
                select: {
                  id: true,
                  name: true,
                },
              },
              defenders: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      }));

      if (!war) {
        throw new NotFoundError(translate('warNotFound'));
      }

      res.status(200).send(war);
    } catch (error) {
      sendError(res, error);
    }
  },
  getHistory: (prisma: PrismaClient) => async (
    req: Request<{ clan: string }>,
    res: Response<ClanWarGetHistoryResponse>,
  ) => {
    try {
      if (!req.params.clan || !isUuid(req.params.clan)) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      const wars = await traced('clanWars.getHistory.findWars', () => prisma.clanWar.findMany({
        where: {
          OR: [
            { attackerId: req.params.clan },
            { defenderId: req.params.clan },
          ],
        },
        include: {
          attacker: {
            select: {
              id: true,
              name: true,
            },
          },
          defender: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        orderBy: { date: 'desc' },
      }));

      res.status(200).send(wars);
    } catch (error) {
      sendError(res, error);
    }
  },
  getAvailableFighters: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { clan: string; war: string }>,
    res: Response<ClanWarGetAvailableFightersResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.body.clan || !req.body.war || !isUuid(req.body.clan) || !isUuid(req.body.war)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      const clan = await traced('clanWars.getAvailableFighters.findClan', () => prisma.clan.findFirst({
        where: {
          id: req.body.clan,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
          brutes: {
            where: {
              userId: user.id,
              deletedAt: null,
            },
            select: {
              id: true,
              clanId: true,
              clanRole: {
                select: {
                  clanId: true,
                  permissions: true,
                },
              },
            },
          },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      if (!clan.brutes.some((brute) => hasPermission(
        brute,
        clan,
        ClanPermission.canSelectWarFighters,
      ))) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const war = await traced('clanWars.getAvailableFighters.findWar', () => prisma.clanWar.findFirst({
        where: {
          id: req.body.war,
          OR: [
            { attackerId: clan.id },
            { defenderId: clan.id },
          ],
        },
        select: {
          id: true,
          fights: { select: { id: true } },
        },
      }));

      if (!war) {
        throw new NotFoundError(translate('warNotFound', user));
      }

      const brutes = await traced('clanWars.getAvailableFighters.findBrutes', () => prisma.brute.findMany({
        where: {
          clanId: clan.id,
          deletedAt: null,
          inClanWarAttackerFighters: {
            none: {
              AND: [
                { clanWarId: war.id },
                { day: { lt: war.fights.length + 1 } },
              ],
            },
          },
          inClanWarDefenderFighters: {
            none: {
              AND: [
                { clanWarId: war.id },
                { day: { lt: war.fights.length + 1 } },
              ],
            },
          },
        },
        select: {
          id: true,
          name: true,
          level: true,
          ranking: true,
          gender: true,
          body: true,
          colors: true,
        },
        orderBy: [
          { ranking: 'asc' },
          { level: 'desc' },
        ],
      }));

      res.status(200).send(brutes);
    } catch (error) {
      sendError(res, error);
    }
  },
  getUsedFighters: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { clan: string; war: string }>,
    res: Response<ClanWarGetUsedFightersResponse>,
  ) => {
    try {
      if (!req.body.clan || !req.body.war || !isUuid(req.body.clan) || !isUuid(req.body.war)) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      const war = await traced('clanWars.getUsedFighters.findWar', () => prisma.clanWar.findFirst({
        where: {
          id: req.body.war,
          OR: [
            { attackerId: req.body.clan },
            { defenderId: req.body.clan },
          ],
        },
        select: {
          id: true,
          fights: { select: { id: true } },
        },
      }));

      if (!war) {
        throw new NotFoundError(translate('warNotFound'));
      }

      const brutes = await traced('clanWars.getUsedFighters.findBrutes', () => prisma.brute.findMany({
        where: {
          clanId: req.body.clan,
          deletedAt: null,
          OR: [
            {
              inClanWarAttackerFighters: {
                some: {
                  AND: [
                    { clanWarId: war.id },
                    { day: { lt: war.fights.length + 1 } },
                  ],
                },
              },
            },
            {
              inClanWarDefenderFighters: {
                some: {
                  AND: [
                    { clanWarId: war.id },
                    { day: { lt: war.fights.length + 1 } },
                  ],
                },
              },
            },
          ],
        },
        select: {
          id: true,
          name: true,
          level: true,
          ranking: true,
          gender: true,
          body: true,
          colors: true,
        },
        orderBy: [
          { ranking: 'asc' },
          { level: 'desc' },
        ],
      }));

      res.status(200).send(brutes);
    } catch (error) {
      sendError(res, error);
    }
  },
  toggleFighter: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { clan: string; war: string; fighter: string; add: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.body.clan
        || !req.body.war
        || !req.body.fighter
        || !req.body.add
        || !isUuid(req.body.clan)
        || !isUuid(req.body.war)
        || !isUuid(req.body.fighter)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      const clan = await traced('clanWars.toggleFighter.findClan', () => prisma.clan.findFirst({
        where: {
          id: req.body.clan,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
          brutes: {
            where: {
              userId: user.id,
              deletedAt: null,
            },
            select: {
              id: true,
              clanId: true,
              clanRole: {
                select: {
                  clanId: true,
                  permissions: true,
                },
              },
            },
          },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      // Check if one of the user's brutes has permission to select war fighters
      const hasWarPermission = clan.brutes.some((b) => hasPermission(
        b,
        clan,
        ClanPermission.canSelectWarFighters,
      ));

      if (!hasWarPermission) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const war = await traced('clanWars.toggleFighter.findWar', () => prisma.clanWar.findFirst({
        where: {
          id: req.body.war,
          OR: [
            { attackerId: clan.id },
            { defenderId: clan.id },
          ],
        },
        select: {
          id: true,
          attackerId: true,
          defenderId: true,
          fights: { select: { id: true } },
        },
      }));

      if (!war) {
        throw new NotFoundError(translate('warNotFound', user));
      }

      // Check if there are already max fighters
      if (req.body.add === 'true') {
        const fighters = await traced('clanWars.toggleFighter.findFighters', () => prisma.clanWarFighters.findUnique({
          where: {
            clanWarId_day: {
              clanWarId: war.id,
              day: war.fights.length + 1,
            },
          },
          select: {
            id: true,
            attackers: { select: { id: true } },
            defenders: { select: { id: true } },
          },
        }));

        if (fighters) {
          if (war.attackerId === clan.id
            && fighters.attackers.length >= ClanWarMaxParticipants) {
            throw new LimitError(translate('maxFightersReached', user));
          }

          if (war.defenderId === clan.id
            && fighters.defenders.length >= ClanWarMaxParticipants) {
            throw new LimitError(translate('maxFightersReached', user));
          }
        }
      }

      const brute = await traced('clanWars.toggleFighter.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.body.fighter,
          clanId: clan.id,
          deletedAt: null,
          inClanWarAttackerFighters: {
            none: {
              AND: [
                { clanWarId: war.id },
                { day: { lt: war.fights.length + 1 } },
              ],
            },
          },
          inClanWarDefenderFighters: {
            none: {
              AND: [
                { clanWarId: war.id },
                { day: { lt: war.fights.length + 1 } },
              ],
            },
          },
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const rosterChange = req.body.add === 'true'
        ? { connect: { id: brute.id } }
        : { disconnect: { id: brute.id } };

      await traced('clanWars.toggleFighter.upsertFighters', () => prisma.clanWarFighters.upsert({
        where: {
          clanWarId_day: {
            clanWarId: war.id,
            day: war.fights.length + 1,
          },
        },
        create: {
          clanWar: { connect: { id: war.id } },
          day: war.fights.length + 1,
          attackers: war.attackerId === clan.id && req.body.add === 'true'
            ? { connect: { id: brute.id } }
            : undefined,
          defenders: war.defenderId === clan.id && req.body.add === 'true'
            ? { connect: { id: brute.id } }
            : undefined,
        },
        update: {
          attackers: war.attackerId === clan.id ? rosterChange : undefined,
          defenders: war.defenderId === clan.id ? rosterChange : undefined,
        },
      }));

      res.status(200).send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  declareFriendlyWar: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { brute: string; clan: string; opponent: string }>,
    res: Response<ClanWarCreateResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.body.brute || !req.body.clan || !req.body.opponent) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (!isUuid(req.body.brute) || !isUuid(req.body.clan) || !isUuid(req.body.opponent)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Check if user owns the brute
      const brute = await traced('clanWars.declareFriendlyWar.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.body.brute,
          deletedAt: null,
          userId: user.id,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if brute is the clan master
      const clan = await traced('clanWars.declareFriendlyWar.findClan', () => prisma.clan.findFirst({
        where: {
          id: req.body.clan,
          masterId: brute.id,
          deletedAt: null,
        },
        select: { id: true },
      }));

      if (!clan) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      // Check if the clan is already in a war
      const war = await traced('clanWars.declareFriendlyWar.findWar', () => prisma.clanWar.count({
        where: {
          OR: [
            { attackerId: clan.id },
            { defenderId: clan.id },
          ],
          status: { not: ClanWarStatus.finished },
        },
      }));

      if (war) {
        throw new ExpectedError(translate('warOngoing', user));
      }

      // Check if the opponent clan exists
      const opponent = await traced('clanWars.declareFriendlyWar.findOpponent', () => prisma.clan.findFirst({
        where: {
          id: req.body.opponent,
          deletedAt: null,
        },
        select: { id: true },
      }));

      if (!opponent) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      // Check clan and opponent equality
      if (clan.id === opponent.id) {
        throw new ForbiddenError(translate('cantFightOwnClan', user));
      }

      // Check if the opponent clan is already in a war
      const opponentWar = await traced('clanWars.declareFriendlyWar.findOpponentWar', () => prisma.clanWar.count({
        where: {
          OR: [
            { attackerId: opponent.id },
            { defenderId: opponent.id },
          ],
          status: { not: ClanWarStatus.finished },
        },
      }));

      if (opponentWar) {
        throw new ForbiddenError(translate('opponentWarOngoing', user));
      }

      // Create the war
      const newWar = await traced('clanWars.declareFriendlyWar.createWar', () => prisma.clanWar.create({
        data: {
          attackerId: clan.id,
          defenderId: opponent.id,
          type: ClanWarType.friendly,
          status: ClanWarStatus.pending,
        },
        select: { id: true },
      }));

      res.status(200).send(newWar);
    } catch (error) {
      sendError(res, error);
    }
  },
  cancel: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { brute: string; clan: string; war: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.body.brute || !req.body.clan || !req.body.war) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (!isUuid(req.body.brute) || !isUuid(req.body.clan) || !isUuid(req.body.war)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Check if the user owns the brute
      const brute = await traced('clanWars.cancel.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.body.brute,
          deletedAt: null,
          userId: user.id,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if brute is the clan master
      const clan = await traced('clanWars.cancel.findClan', () => prisma.clan.findFirst({
        where: {
          id: req.body.clan,
          masterId: brute.id,
        },
        select: { id: true },
      }));

      if (!clan) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const war = await traced('clanWars.cancel.findWar', () => prisma.clanWar.findFirst({
        where: {
          id: req.body.war,
          status: ClanWarStatus.pending,
          OR: [
            { attackerId: clan.id },
            { defenderId: clan.id },
          ],
        },
        select: { id: true },
      }));

      if (!war) {
        throw new NotFoundError(translate('warNotFound', user));
      }

      await traced('clanWars.cancel.deleteWar', () => prisma.clanWar.delete({
        where: { id: war.id },
      }));

      res.status(200).send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  accept: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { brute: string; clan: string; war: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.body.brute || !req.body.clan || !req.body.war) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (!isUuid(req.body.brute) || !isUuid(req.body.clan) || !isUuid(req.body.war)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Check if the user owns the brute
      const brute = await traced('clanWars.accept.findBrute', () => prisma.brute.findFirst({
        where: {
          id: req.body.brute,
          deletedAt: null,
          userId: user.id,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const war = await traced('clanWars.accept.findWar', () => prisma.clanWar.findFirst({
        where: {
          id: req.body.war,
          defenderId: req.body.clan,
          status: ClanWarStatus.pending,
          defender: {
            masterId: brute.id,
            deletedAt: null,
          },
        },
        select: {
          id: true,
          attackerId: true,
        },
      }));

      if (!war) {
        throw new NotFoundError(translate('warNotFound', user));
      }

      const attackerId = war.attackerId;

      if (!attackerId) {
        throw new Error('War attackerId is null, this should never happen');
      }

      // Check if the attacker is still valid (not deleted)
      const attacker = await traced('clanWars.accept.findAttacker', () => prisma.clan.findFirst({
        where: {
          id: attackerId,
          deletedAt: null,
        },
        select: { id: true },
      }));

      if (!attacker) {
        // Cancel the war if the attacker clan has been deleted
        await traced('clanWars.accept.deleteWar', () => prisma.clanWar.delete({
          where: { id: war.id },
        }));

        throw new NotFoundError(translate('clanNotFound', user));
      }

      await traced('clanWars.accept.updateWar', () => prisma.clanWar.update({
        where: {
          id: war.id,
        },
        data: {
          status: ClanWarStatus.ongoing,
          date: new Date(),
        },
      }));

      res.status(200).send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  getFight: (prisma: PrismaClient) => async (
    req: Request<{ warId: string, fightId: string }>,
    res: Response<FightGetResponse>,
  ) => {
    try {
      if (!req.params.warId || !req.params.fightId) {
        throw new MissingElementError(translate('missingParameters'));
      }

      if (!isUuid(req.params.warId) || !isUuid(req.params.fightId)) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      // Get fight
      const fight = await traced('clanWars.getFight.findFight', () => prisma.fight.findFirst({
        where: {
          id: req.params.fightId,
          clanWarId: req.params.warId,
        },
        include: {
          favoritedBy: {
            select: { id: true },
          },
        },
      }));

      if (!fight) {
        throw new NotFoundError(translate('fightNotFound'));
      }

      res.send(fight);
    } catch (error) {
      sendError(res, error);
    }
  },
};

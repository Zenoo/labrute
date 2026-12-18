import {
  bosses,
  canManageClanRole,
  ClanAssignRoleResponse,
  ClanChallengeBossResponse,
  ClanCreateResponse,
  ClanCreateRoleResponse,
  ClanDeleteRoleResponse,
  ClanGetForAdminResponse,
  ClanGetRolesResponse,
  ClanGetResponse,
  ClanGetThreadResponse,
  ClanGetThreadsResponse, ClanListResponse,
  ClanRemoveRoleResponse, ClanSort, ClanUpdateRoleResponse, ExpectedError,
  FightLogTemplateCount,
  ForbiddenError,
  getCalculatedBrute, getFightsLeft,
  isUuid,
  LimitError, MissingElementError, NotFoundError,
  randomBetween,
  ClanCreateRoleRequest,
  ClanUpdateRoleRequest,
  hasPermission,
  ClanTransferOwnershipRequest,
  InvalidAPIUseError,
} from '@labrute/core';
import {
  BossName,
  Clan, ClanPermission, ClanWarStatus, LogType, Prisma, PrismaClient, User,
} from '@labrute/prisma';
import type { Request, Response } from 'express';
import { DISCORD, LOGGER } from '../context.js';
import { auth } from '../utils/auth.js';
import { updateClanPoints } from '../utils/clan/updateClanPoints.js';
import { generateFight, GenerateFightResult } from '../utils/fight/generateFight.js';
import { ilike } from '../utils/ilike.js';
import { sanitizeClanPost } from '../utils/sanitizeClanPost.js';
import { sendError } from '../utils/sendError.js';
import { ServerState } from '../utils/ServerState.js';
import { translate } from '../utils/translate.js';
import { traced } from '../utils/trace.js';

// Keep role authorization and ownership decisions current until their writes commit.
const lockClan = (tx: Prisma.TransactionClient, id: string) => (
  tx.$queryRaw`SELECT id FROM "Clan" WHERE id = ${id}::uuid FOR UPDATE`
);

const getClanRoleActors = async (tx: Prisma.TransactionClient, id: string, user: Pick<User, 'id' | 'lang'>) => {
  await lockClan(tx, id);

  const clan = await tx.clan.findFirst({
    where: {
      id,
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
              id: true,
              clanId: true,
              permissions: true,
            },
          },
        },
      },
    },
  });

  if (!clan) {
    throw new NotFoundError(translate('clanNotFound', user));
  }

  return clan;
};

const isClanPermissionList = (value: unknown): value is ClanPermission[] => (
  Array.isArray(value)
  && value.every((permission) => Object.values(ClanPermission).includes(permission))
);

export const Clans = {
  list: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<ClanListResponse>,
  ) => {
    try {
      if (!req.query.page) {
        throw new MissingElementError('Missing page number');
      }

      const page = +req.query.page;

      if (page < 1) {
        throw new MissingElementError('Page number must be greater than 0');
      }

      const { search } = req.query;

      if (search && typeof search !== 'string') {
        throw new ExpectedError('Invalid search parameter');
      }

      const sort = req.query.sort ? +req.query.sort as ClanSort : ClanSort.points;

      let clans: (Clan & {
        'brutesId': string[],
        'masterName': string,
      })[] = [];

      if (search) {
        clans = await traced('clans.list.search', () => prisma.$queryRaw`
          SELECT c.*, array_agg(b.id) AS "brutesId", m.name AS "masterName"
          FROM "Clan" AS c
          LEFT JOIN "Brute" AS b ON c.id = b."clanId"
          LEFT JOIN "Brute" AS m ON c."masterId" = m.id
          WHERE c."deletedAt" IS NULL AND c.name ILIKE ${`%${search}%`}
          GROUP BY c.id, m.name
          ORDER BY ${Prisma.sql([sort === ClanSort.points ? 'points' : 'elo'])} DESC, c.name ASC
          OFFSET ${(page - 1) * 15}
          LIMIT 15;
        `);
      } else {
        clans = await traced('clans.list.noSearch', () => prisma.$queryRaw`
          SELECT c.*, array_agg(b.id) AS "brutesId", m.name AS "masterName"
          FROM "Clan" AS c
          LEFT JOIN "Brute" AS b ON c.id = b."clanId"
          LEFT JOIN "Brute" AS m ON c."masterId" = m.id
          WHERE c."deletedAt" IS NULL
          GROUP BY c.id, m.name
          ORDER BY ${Prisma.sql([sort === ClanSort.points ? 'points' : 'elo'])} DESC, c.name ASC
          OFFSET ${(page - 1) * 15}
          LIMIT 15;
        `);
      }

      res.status(200).send(clans.map((clan) => ({
        id: clan.id,
        name: clan.name,
        deletedAt: clan.deletedAt,
        elo: clan.elo,
        limit: clan.limit,
        points: clan.points,
        boss: clan.boss,
        participateInClanWar: clan.participateInClanWar,
        damageOnBoss: clan.damageOnBoss,
        masterId: clan.masterId,
        master: {
          name: clan.masterName,
        },
        brutes: clan.brutesId.map((id: string) => ({ id })),
      })));
    } catch (error) {
      sendError(res, error);
    }
  },
  create: (prisma: PrismaClient) => async (
    req: Request<{ brute: string }, unknown, { name: string }>,
    res: Response<ClanCreateResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.brute || !req.body.name) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const brute = await traced('clans.create.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          eventId: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
          level: true,
          ranking: true,
          ascensions: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if brute is already in clan
      if (brute.clanId) {
        throw new ForbiddenError(translate('alreadyInClan', user));
      }

      if (typeof req.body.name !== 'string') {
        throw new ExpectedError(translate('invalidParameters', user));
      }

      const clanName = req.body.name.trim();

      // Check for clan name length
      if (clanName.length < 3 || clanName.length > 50) {
        throw new LimitError(translate('clanNameLength', user));
      }

      // Check if clan name is available
      const clanExists = await traced('clans.create.checkClanName', () => prisma.clan.count({
        where: {
          deletedAt: null,
          name: ilike(clanName),
        },
      }));

      if (clanExists) {
        throw new ForbiddenError(translate('clanNameAlreadyTaken', user));
      }

      // Check name for banned words
      const banned: { count: bigint }[] = await traced('clans.create.checkBannedWords', () => prisma.$queryRaw`SELECT COUNT(*) FROM "BannedWord" WHERE ${clanName.toLowerCase()} LIKE CONCAT('%', word, '%')`);

      if (typeof banned?.[0]?.count !== 'bigint') {
        throw new ExpectedError('Error while checking banned words');
      }

      if (banned[0].count > 0) {
        throw new ForbiddenError(translate('nameContainsBannedWord', user));
      }

      const clan = await traced('clans.create.createClan', () => prisma.clan.create({
        data: {
          name: clanName,
          master: { connect: { id: brute.id } },
          brutes: { connect: { id: brute.id } },
          boss: BossName.Cerberus,
        },
        select: {
          id: true,
          name: true,
        },
      }));

      // Update clan points
      await updateClanPoints(prisma, clan.id, 'add', brute);

      // Remove brute join request
      await traced('clans.create.removeBruteJoinRequest', () => prisma.brute.update({
        where: { id: brute.id },
        data: { wantToJoinClanId: null },
        select: { id: true },
      }));

      res.status(200).send(clan);
    } catch (error) {
      sendError(res, error);
    }
  },
  get: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response<ClanGetResponse>,
  ) => {
    try {
      if (!req.params.id || !isUuid(req.params.id)) {
        throw new MissingElementError('Missing clan id');
      }

      const { id } = req.params;

      const clan = await traced('clans.get.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        include: {
          master: {
            select: {
              id: true,
              gender: true,
              name: true,
              body: true,
              colors: true,
            },
          },
          brutes: {
            include: {
              user: {
                select: {
                  lastSeen: true,
                },
              },
              clanRole: {
                select: {
                  id: true,
                  name: true,
                  clanId: true,
                  permissions: true,
                },
              },
            },
            orderBy: [
              { ranking: 'asc' },
              { level: 'desc' },
            ],
          },
          joinRequests: {
            include: {
              user: {
                select: {
                  lastSeen: true,
                },
              },
            },
            orderBy: [
              { ranking: 'asc' },
              { level: 'desc' },
            ],
          },
          bossDamages: {
            select: {
              brute: {
                select: {
                  id: true,
                  name: true,
                },
              },
              damage: true,
            },
            orderBy: { damage: 'desc' },
          },
          attacks: {
            select: {
              id: true,
              status: true,
              type: true,
              defender: {
                select: {
                  id: true,
                  name: true,
                  master: {
                    select: {
                      id: true,
                      gender: true,
                      name: true,
                      body: true,
                      colors: true,
                    },
                  },
                },
              },
            },
            where: {
              status: {
                not: ClanWarStatus.finished,
              },
            },
          },
          defenses: {
            select: {
              id: true,
              status: true,
              type: true,
              attacker: {
                select: {
                  id: true,
                  name: true,
                  master: {
                    select: {
                      id: true,
                      gender: true,
                      name: true,
                      body: true,
                      colors: true,
                    },
                  },
                },
              },
            },
            where: {
              status: {
                not: ClanWarStatus.finished,
              },
            },
          },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound'));
      }

      // Reorder brutes to have the master first
      const masterIndex = clan.brutes.findIndex((b) => b.id === clan.masterId);

      if (masterIndex !== -1) {
        const [master] = clan.brutes.splice(masterIndex, 1);

        if (master) {
          clan.brutes.unshift(master);
        }
      }

      res.status(200).send(
        {
          ...clan,
          bossDamages: clan.bossDamages.filter(
            (damage) => damage.brute !== undefined,
          ),
        },
      );
    } catch (error) {
      sendError(res, error);
    }
  },
  request: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      const clan = await traced('clans.request.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          limit: true,
          brutes: { select: { id: true } },
          joinRequests: { select: { id: true } },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      const brute = await traced('clans.request.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          eventId: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if brute is already in clan
      if (brute.clanId) {
        throw new ForbiddenError(translate('alreadyInClan', user));
      }

      // Check if clan is full
      if (clan.brutes.length >= clan.limit) {
        throw new LimitError(translate('clanFull', user));
      }

      // Check if brute already sent a request
      const request = clan.joinRequests.find((r) => r.id === brute.id);

      if (request) {
        throw new LimitError(translate('alreadyRequested', user));
      }

      // Create request
      await traced('clans.request.createRequest', () => prisma.clan.update({
        where: { id },
        data: { joinRequests: { connect: { id: brute.id } } },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  cancelRequest: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      const clan = await traced('clans.cancelRequest.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          limit: true,
          joinRequests: { select: { id: true } },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      const brute = await traced('clans.cancelRequest.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if brute sent a request
      const request = clan.joinRequests.find((r) => r.id === brute.id);

      if (!request) {
        throw new NotFoundError(translate('noRequestFound', user));
      }

      // Delete request
      await traced('clans.cancelRequest.deleteRequest', () => prisma.clan.update({
        where: { id },
        data: { joinRequests: { disconnect: { id: brute.id } } },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  accept: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      await prisma.$transaction(async (tx) => {
        await lockClan(tx, id);

        const clan = await traced('clans.accept.findClan', () => tx.clan.findFirst({
          where: {
            id,
            deletedAt: null,
          },
          select: {
            id: true,
            limit: true,
            masterId: true,
            joinRequests: { select: { id: true } },
            brutes: {
              where: { deletedAt: null },
              select: {
                id: true,
              },
            },
          },
        }));

        const userClanBrutes = await traced('clans.accept.findUserClanBrutes', () => tx.brute.findMany({
          where: {
            userId: user.id,
            deletedAt: null,
            clanId: id,
          },
          select: {
            id: true,
            clanId: true,
            clanRole: {
              select: {
                id: true,
                name: true,
                permissions: true,
                clanId: true,
              },
            },
          },
        }));

        if (!clan) {
          throw new NotFoundError(translate('clanNotFound', user));
        }

        if (userClanBrutes.length === 0) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        // Check if brute has permission to accept join requests
        const hasPerm = userClanBrutes.some(
          (b) => hasPermission(b, clan, ClanPermission.canAcceptJoinRequests),
        );

        if (!hasPerm) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const brute = await traced('clans.accept.findBrute', () => tx.brute.findFirst({
          where: {
            nameLower: req.params.brute?.toLowerCase(),
            deletedAt: null,
          },
          select: {
            id: true,
            clanId: true,
            level: true,
            ranking: true,
            ascensions: true,
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }

        // Check if brute is already in clan
        if (brute.clanId) {
          throw new ForbiddenError(translate('alreadyInClan', user));
        }

        // Check if clan is full
        if (clan.brutes.length >= clan.limit) {
          throw new LimitError(translate('clanFull', user));
        }

        // Check if brute sent a request
        const request = clan.joinRequests.find((r) => r.id === brute.id);

        if (!request) {
          throw new NotFoundError(translate('noRequestFound', user));
        }

        // Update clan
        await traced('clans.accept.updateClan', () => tx.clan.update({
          where: { id },
          data: {
            brutes: { connect: { id: brute.id } },
            joinRequests: { disconnect: { id: brute.id } },
          },
          select: { id: true },
        }));

        // Clear old brute role if any
        await traced('clans.accept.clearOldBruteRole', () => tx.brute.update({
          where: {
            id: brute.id,
          },
          data: { clanRoleId: null },
        }));

        // Update clan points
        await updateClanPoints(tx, clan.id, 'add', brute);
      });

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  reject: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      const clan = await traced('clans.reject.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
          joinRequests: { select: { id: true } },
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
                  id: true,
                  name: true,
                  permissions: true,
                  clanId: true,
                },
              },
            },
          },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      if (clan.brutes.length === 0) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      // Check if brute has permission to reject join requests
      const hasPerm = clan.brutes.some(
        (b) => hasPermission(b, clan, ClanPermission.canRejectJoinRequests),
      );

      if (!hasPerm) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const brute = await traced('clans.reject.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          wantToJoinClanId: id,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Delete request
      await traced('clans.reject.updateClan', () => prisma.clan.update({
        where: { id },
        data: { joinRequests: { disconnect: { id: brute.id } } },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  remove: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      await prisma.$transaction(async (tx) => {
        await lockClan(tx, id);

        const clan = await traced('clans.remove.findClan', () => tx.clan.findFirst({
          where: {
            id,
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
                    id: true,
                    name: true,
                    permissions: true,
                    clanId: true,
                  },
                },
              },
            },
          },
        }));

        if (!clan) {
          throw new NotFoundError(translate('clanNotFound', user));
        }

        if (clan.brutes.length === 0) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        // Check if brute has permission to remove members
        const hasPerm = clan.brutes.some(
          (b) => hasPermission(b, clan, ClanPermission.canRemoveMembers),
        );

        if (!hasPerm) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const brute = await traced('clans.remove.findBrute', () => tx.brute.findFirst({
          where: {
            nameLower: req.params.brute?.toLowerCase(),
            deletedAt: null,
          },
          select: {
            id: true,
            level: true,
            ranking: true,
            ascensions: true,
            clanId: true,
            clanRoleId: true,
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }

        // Check if brute is in clan
        if (brute.clanId !== clan.id) {
          throw new NotFoundError(translate('unauthorized', user));
        }

        if (brute.id === clan.masterId) {
          throw new ForbiddenError(translate('masterCannotLeave', user));
        }

        // Remove brute clan role
        if (brute.clanRoleId) {
          await traced('clans.remove.removeClanRole', () => tx.brute.update({
            where: { id: brute.id },
            data: { clanRoleId: null },
          }));
        }

        // Update clan
        await traced('clans.remove.updateClan', () => tx.clan.update({
          where: { id },
          data: {
            brutes: { disconnect: { id: brute.id } },
          },
          select: { id: true },
        }));

        // Update clan points
        await updateClanPoints(tx, clan.id, 'remove', brute);

        // Get current clan war
        const currentWar = await traced('clans.remove.findCurrentWar', () => tx.clanWar.findFirst({
          where: {
            OR: [
              { attackerId: id },
              { defenderId: id },
            ],
            status: ClanWarStatus.ongoing,
          },
          select: {
            id: true,
            fights: { select: { id: true } },
          },
        }));

        if (currentWar) {
          const day = currentWar.fights.length + 1;

          // Get fighters for the current day
          const fighters = await traced('clans.remove.findFighters', () => tx.clanWarFighters.findFirst({
            where: {
              clanWarId: currentWar.id,
              day,
              OR: [
                { attackers: { some: { id: brute.id } } },
                { defenders: { some: { id: brute.id } } },
              ],
            },
            select: {
              attackers: { select: { id: true } },
              defenders: { select: { id: true } },
            },
          }));

          if (fighters) {
          // Remove brute from war current fighters

            if (fighters.attackers.some((b) => b.id === brute.id)) {
              await traced('clans.remove.updateAttackers', () => tx.clanWarFighters.update({
                where: {
                  clanWarId_day: {
                    clanWarId: currentWar.id,
                    day,
                  },
                },
                data: {
                  attackers: { disconnect: { id: brute.id } },
                },
              }));
            } else {
              await traced('clans.remove.updateDefenders', () => tx.clanWarFighters.update({
                where: {
                  clanWarId_day: {
                    clanWarId: currentWar.id,
                    day,
                  },
                },
                data: {
                  defenders: { disconnect: { id: brute.id } },
                },
              }));
            }
          }
        }
      });

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  leave: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      await prisma.$transaction(async (tx) => {
        await lockClan(tx, id);

        const clan = await traced('clans.leave.findClan', () => tx.clan.findFirst({
          where: {
            id,
            deletedAt: null,
          },
          select: {
            id: true,
            masterId: true,
            brutes: { select: { id: true } },
          },
        }));

        if (!clan) {
          throw new NotFoundError(translate('clanNotFound', user));
        }

        const brute = await traced('clans.leave.findBrute', () => tx.brute.findFirst({
          where: {
            userId: user.id,
            nameLower: req.params.brute?.toLowerCase(),
            deletedAt: null,
          },
          select: {
            id: true,
            level: true,
            ranking: true,
            ascensions: true,
            clanRoleId: true,
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }

        // Check if brute is in clan
        if (!clan.brutes.some((b) => b.id === brute.id)) {
          throw new NotFoundError(translate('unauthorized', user));
        }

        // Check if brute is the clan master
        if (clan.masterId === brute.id) {
        // Check if clan has other members
          if (clan.brutes.length > 1) {
            throw new ForbiddenError(translate('masterCannotLeave', user));
          }

          // Set clan as deleted
          await traced('clans.leave.deleteClan', () => tx.clan.update({
            where: { id: clan.id },
            data: {
              deletedAt: new Date(),
              master: { disconnect: true },
              brutes: { disconnect: { id: brute.id } },
              roles: { deleteMany: {} },
            },
          }));
        } else {

          // Remove brute clan role
          if (brute.clanRoleId) {
            await traced('clans.leave.removeClanRole', () => tx.brute.update({
              where: { id: brute.id },
              data: { clanRoleId: null },
              select: { id: true },
            }));
          }

          // Remove brute from clan
          await traced('clans.leave.updateClan', () => tx.clan.update({
            where: { id },
            data: {
              brutes: { disconnect: { id: brute.id } },
            },
            select: { id: true },
          }));

          // Update clan points
          await updateClanPoints(tx, clan.id, 'remove', brute);
        }

        // Get current clan war
        const currentWar = await traced('clans.leave.findCurrentWar', () => tx.clanWar.findFirst({
          where: {
            OR: [
              { attackerId: id },
              { defenderId: id },
            ],
            status: ClanWarStatus.ongoing,
          },
          select: {
            id: true,
            fights: { select: { id: true } },
          },
        }));

        if (currentWar) {
          const day = currentWar.fights.length + 1;

          // Get fighters for the current day
          const fighters = await traced('clans.leave.findFighters', () => tx.clanWarFighters.findFirst({
            where: {
              clanWarId: currentWar.id,
              day,
              OR: [
                { attackers: { some: { id: brute.id } } },
                { defenders: { some: { id: brute.id } } },
              ],
            },
            select: {
              attackers: { select: { id: true } },
              defenders: { select: { id: true } },
            },
          }));

          if (fighters) {
          // Remove brute from war current fighters

            if (fighters.attackers.some((b) => b.id === brute.id)) {
              await traced('clans.leave.updateAttackers', () => tx.clanWarFighters.update({
                where: {
                  clanWarId_day: {
                    clanWarId: currentWar.id,
                    day,
                  },
                },
                data: {
                  attackers: { disconnect: { id: brute.id } },
                },
              }));
            } else {
              await traced('clans.leave.updateDefenders', () => tx.clanWarFighters.update({
                where: {
                  clanWarId_day: {
                    clanWarId: currentWar.id,
                    day,
                  },
                },
                data: {
                  defenders: { disconnect: { id: brute.id } },
                },
              }));
            }
          }
        }
      });

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  getThreads: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string }>,
    res: Response<ClanGetThreadsResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const brute = await traced('clans.getThreads.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const { id } = req.params;

      // Check if the brute is in the clan
      if (brute.clanId !== id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const clan = await traced('clans.getThreads.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: { masterId: true },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      // Get clan threads
      const threads = await traced('clans.getThreads.findThreads', () => prisma.clanThread.findMany({
        where: {
          clanId: id,
          clan: {
            brutes: {
              some: { nameLower: req.params.brute?.toLowerCase() },
            },
          },
        },
        include: {
          creator: {
            select: {
              id: true,
              name: true,
            },
          },
          posts: {
            select: {
              date: true,
              author: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
            orderBy: { date: 'desc' },
            take: 1,
          },
        },
        orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }],
      }));

      res.status(200).send({
        masterId: clan.masterId,
        threads,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  createThread: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string }, unknown, { title: string, content: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const message = typeof req.body.content === 'string' ? sanitizeClanPost(req.body.content) : '';

      if (!req.body.title || !message.trim()) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { id } = req.params;

      const brute = await traced('clans.createThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if the brute is in the clan
      if (brute.clanId !== id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const thread = await traced('clans.createThread.createThread', () => prisma.clanThread.create({
        data: {
          title: req.body.title,
          clan: { connect: { id } },
          creator: { connect: { id: brute.id } },
          posts: {
            create: {
              author: { connect: { id: brute.id } },
              message,
            },
          },
        },
        select: { id: true },
      }));

      res.status(200).send(thread);
    } catch (error) {
      sendError(res, error);
    }
  },
  updateThread: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string, threadId: string },
      unknown, { title: string, content: string, postId: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      if (!req.params.threadId || !isUuid(req.params.threadId)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (typeof req.body.title !== 'string' || typeof req.body.content !== 'string' || typeof req.body.postId !== 'string') {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const message = typeof req.body.content === 'string' ? sanitizeClanPost(req.body.content) : '';

      if (!req.body.title || !message.trim() || !req.body.postId || !isUuid(req.body.postId)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { id, threadId } = req.params;

      const brute = await traced('clans.updateThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const clanId = brute.clanId;

      // Check if the brute is in the clan
      if (clanId !== id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const thread = await traced('clans.updateThread.findThread', () => prisma.clanThread.findFirst({
        where: {
          id: threadId,
          clanId,
        },
        select: {
          id: true,
          creatorId: true,
        },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      // Check if the brute is the thread creator
      if (brute.id !== thread.creatorId) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      await traced('clans.updateThread.updateThread', () => prisma.clanThread.update({
        where: { id: threadId },
        data: {
          title: req.body.title,
        },
        select: { id: true },
      }));

      await traced('clans.updateThread.updatePost', () => prisma.clanPost.update({
        where: {
          id: req.body.postId,
          threadId,
          authorId: brute.id,
        },
        data: {
          message,
        },
        select: { id: true },
      }));

      res.status(200).send({
        message: 'ok',
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  createPost: (prisma: PrismaClient) => async (
    req: Request<
      { brute: string, id: string },
      unknown,
      { content: string }
    >,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      const message = typeof req.body.content === 'string' ? sanitizeClanPost(req.body.content) : '';

      if (!message.trim()) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { id } = req.params;

      const brute = await traced('clans.createPost.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Get thread
      const thread = await traced('clans.createPost.findThread', () => prisma.clanThread.findFirst({
        where: { id },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      // Check if the brute is in the clan
      if (brute.clanId !== thread.clanId) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const post = await traced('clans.createPost.createPost', () => prisma.clanPost.create({
        data: {
          thread: { connect: { id } },
          author: { connect: { id: brute.id } },
          message,
        },
        select: { id: true },
      }));

      // Update thread updatedAt and post count
      await traced('clans.createPost.updateThread', () => prisma.clanThread.update({
        where: { id },
        data: {
          updatedAt: new Date(),
          postCount: {
            increment: 1,
          },
        },
        select: { id: true },
      }));

      res.status(200).send(post);
    } catch (error) {
      sendError(res, error);
    }
  },
  lockThread: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string, threadId: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.threadId
        || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      const { id, threadId } = req.params;

      const brute = await traced('clans.lockThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const clan = await traced('clans.lockThread.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      // Check if the brute is in the clan
      if (brute.clanId !== clan.id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      // Check if brute is the clan master (lock/unlock is master-only for now)
      if (clan.masterId !== brute.id) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const thread = await traced('clans.lockThread.findThread', () => prisma.clanThread.findFirst({
        where: {
          id: threadId,
          clanId: clan.id,
        },
        select: { id: true },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      await traced('clans.lockThread.updateThread', () => prisma.clanThread.update({
        where: { id: threadId },
        data: { locked: true },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  getThread: (prisma: PrismaClient) => async (
    req: Request<
      { brute: string, id: string, threadId: string },
      unknown,
      never,
      { page: string }
    >,
    res: Response<ClanGetThreadResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.threadId
        || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      if (!req.query.page || +req.query.page < 1) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      const { id, threadId } = req.params;

      const brute = await traced('clans.getThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Check if the brute is in the clan
      if (brute.clanId !== id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const thread = await traced('clans.getThread.findThread', () => prisma.clanThread.findFirst({
        where: {
          id: threadId,
          clanId: id,
        },
        include: {
          posts: {
            take: 10,
            skip: (+req.query.page - 1) * 10,
            orderBy: { date: 'asc' },
            include: {
              author: true,
            },
          },
          clan: {
            select: {
              id: true,
              masterId: true,
              name: true,
            },
          },
        },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      res.status(200).send(thread);
    } catch (error) {
      sendError(res, error);
    }
  },
  challengeBoss: (prisma: PrismaClient) => async (
    req: Request<
      { brute: string, id: string }
    >,
    res: Response<ClanChallengeBossResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (typeof req.params.brute !== 'string') {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      const baseBrute = await traced('clans.challengeBoss.findBaseBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
        },
      }));

      if (!baseBrute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Get current modifiers
      const modifiers = await ServerState.getModifiers(prisma);

      const brute = getCalculatedBrute(baseBrute, modifiers);

      // Check if the brute has fights left
      if (getFightsLeft(brute) <= 0) {
        throw new LimitError(translate('noFightsLeft', user));
      }

      const { id } = req.params;

      // Check if the brute is in the clan
      if (brute.clanId !== id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const clan = await traced('clans.challengeBoss.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          boss: true,
          damageOnBoss: true,
        },
      }));

      if (!clan) {
        throw new MissingElementError(translate('clanNotFound', user));
      }

      // Get boss
      const boss = bosses.find((b) => b.name === clan.boss);

      if (!boss) {
        throw new NotFoundError('Boss not found');
      }

      // Update brute last fight and fights left
      await traced('clans.challengeBoss.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          lastFight: new Date(),
          fightsLeft: getFightsLeft(brute) - 1,
        },
        select: { id: true },
      }));

      // Generate fight (retry if failed)
      let generatedFight: GenerateFightResult | null = null;
      let expectedError: ExpectedError | null = null;
      let retry = 0;
      let bossXpGains = 0;
      let bossGoldGains = 0;

      while (!generatedFight && !expectedError && retry < 10) {
        try {
          retry += 1;

          const newGeneratedFight = await generateFight({
            prisma,
            team1: { brutes: [brute] },
            team2: {
              bosses: [
                {
                  ...boss,
                  startHP: boss.hp - Math.floor(clan.damageOnBoss / boss.count),
                },
              ],
            },
            modifiers,
            backups: false,
            achievements: false,
            clanId: clan.id,
          });

          generatedFight = newGeneratedFight;

          if (newGeneratedFight.boss?.defeated) {
            bossXpGains = newGeneratedFight.boss.xp;
            bossGoldGains = newGeneratedFight.boss.gold;
          }
        } catch (error: unknown) {
          if (!(error instanceof Error)) {
            throw error;
          }

          if (error instanceof ExpectedError) {
            expectedError = error;
          } else {
            LOGGER.log(`Error while generating fight between ${brute.name} and ${clan.boss}, retrying...`);
            DISCORD().sendError(error);
          }
        }
      }

      if (expectedError || !generatedFight) {
        throw expectedError;
      }

      // Save important fight data
      const { id: fightId } = await traced('clans.challengeBoss.createFight', () => prisma.fight.create({
        data: generatedFight.data,
        select: { id: true },
      }));

      if (generatedFight.boss && !generatedFight.boss.defeated) {
        // Add boss fight log
        await traced('clans.challengeBoss.createBossFightLog', () => prisma.log.create({
          data: {
            type: LogType.bossFight,
            currentBruteId: brute.id,
            brute: generatedFight.data.winner,
            template: randomBetween(0, FightLogTemplateCount - 1).toString(),
            fightId,
          },
        }));
      }

      // Send fight id to client
      res.status(200).send({
        id: fightId,
        xp: bossXpGains,
        gold: bossGoldGains,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  pinThread: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string, threadId: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.threadId
        || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      const { id, threadId } = req.params;

      const brute = await traced('clans.pinThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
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
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const clan = await traced('clans.pinThread.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      if (brute.clanId !== clan.id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      if (!hasPermission(brute, clan, ClanPermission.canPinThreads)) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const thread = await traced('clans.pinThread.findThread', () => prisma.clanThread.findFirst({
        where: {
          id: threadId,
          clanId: clan.id,
        },
        select: { id: true },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      await traced('clans.pinThread.updateThread', () => prisma.clanThread.update({
        where: { id: threadId },
        data: { pinned: true },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  unpinThread: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string, threadId: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.threadId
        || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      const { id, threadId } = req.params;

      const brute = await traced('clans.pinThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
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
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const clan = await traced('clans.pinThread.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      if (brute.clanId !== clan.id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      if (!hasPermission(brute, clan, ClanPermission.canUnpinThreads)) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      const thread = await traced('clans.pinThread.findThread', () => prisma.clanThread.findFirst({
        where: {
          id: threadId,
          clanId: clan.id,
        },
        select: { id: true },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      await traced('clans.pinThread.updateThread', () => prisma.clanThread.update({
        where: { id: threadId },
        data: { pinned: false },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  deleteThread: (prisma: PrismaClient) => async (
    req: Request<{ brute: string, id: string, threadId: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.threadId
        || !isUuid(req.params.threadId)) {
        throw new InvalidAPIUseError(user, translate('missingId', user));
      }

      const { id, threadId } = req.params;

      const brute = await traced('clans.pinThread.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.brute?.toLowerCase(),
          deletedAt: null,
          userId: user.id,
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
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      const clan = await traced('clans.pinThread.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      if (brute.clanId !== clan.id) {
        throw new ForbiddenError(translate('notYourClan', user));
      }

      const thread = await traced('clans.pinThread.findThread', () => prisma.clanThread.findFirst({
        where: {
          id: threadId,
          clanId: clan.id,
        },
        select: {
          id: true,
          creatorId: true,
        },
      }));

      if (!thread) {
        throw new NotFoundError(translate('threadNotFound', user));
      }

      const canDelete = hasPermission(brute, clan, ClanPermission.canDeleteThreads);

      if (!canDelete && thread.creatorId !== brute.id) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      await traced('clans.pinThread.deletePosts', () => prisma.clanPost.deleteMany({
        where: {
          threadId,
        },
      }));

      await traced('clans.pinThread.deleteThread', () => prisma.clanThread.delete({
        where: {
          id: threadId,
          clanId: clan.id,
        },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  setMaster: (prisma: PrismaClient) => async (
    req: Request<{ id: string; brute: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      await prisma.$transaction(async (tx) => {
        await lockClan(tx, id);

        const clan = await traced('clans.setMaster.findClan', () => tx.clan.findFirst({
          where: {
            id,
            deletedAt: null,
          },
          select: {
            id: true,
            masterId: true,
            brutes: { select: { id: true } },
          },
        }));

        if (!clan) {
          throw new NotFoundError(translate('clanNotFound', user));
        }

        const userBrutes = await traced('clans.setMaster.findUserBrutes', () => tx.brute.findMany({
          where: {
            userId: user.id,
            deletedAt: null,
          },
          select: { id: true },
        }));

        // Check if one of the user brutes is the clan master
        if (!userBrutes.some((b) => b.id === clan.masterId)) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const brute = await traced('clans.setMaster.findBrute', () => tx.brute.findFirst({
          where: {
            nameLower: req.params.brute?.toLowerCase(),
            deletedAt: null,
          },
          select: {
            id: true,
            level: true,
            ranking: true,
            clanId: true,
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }

        // Check if brute is in clan
        if (brute.clanId !== clan.id) {
          throw new NotFoundError(translate('unauthorized', user));
        }

        // Update clan
        await traced('clans.setMaster.updateClan', () => tx.clan.update({
          where: { id },
          data: { masterId: brute.id },
          select: { id: true },
        }));
      });

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  toggleClanWarParticipation: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      const clan = await traced('clans.toggleClanWarParticipation.findClan', () => prisma.clan.findFirst({
        where: {
          id,
          deletedAt: null,
        },
        select: {
          id: true,
          participateInClanWar: true,
          masterId: true,
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      const userBrutes = await traced('clans.toggleClanWarParticipation.findUserBrutes', () => prisma.brute.findMany({
        where: {
          userId: user.id,
          deletedAt: null,
        },
        select: { id: true },
      }));

      // Check if one of the user brutes is the clan master
      if (!userBrutes.some((b) => b.id === clan.masterId)) {
        throw new ForbiddenError(translate('unauthorized', user));
      }

      await traced('clans.toggleClanWarParticipation.updateClan', () => prisma.clan.update({
        where: { id },
        data: { participateInClanWar: !clan.participateInClanWar },
        select: { id: true },
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  getForAdmin: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response<ClanGetForAdminResponse>,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      const clan = await traced('clans.getForAdmin.findClan', () => prisma.clan.findUnique({
        where: { id: req.params.id },
        include: {
          brutes: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      res.status(200).send(clan);
    } catch (error) {
      sendError(res, error);
    }
  },
  adminUpdate: (prisma: PrismaClient) => async (
    req: Request<{ id: string }, unknown, Clan>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      const clan = await traced('clans.adminUpdate.findClan', () => prisma.clan.findUnique({
        where: { id: req.params.id },
        select: { id: true },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      await traced('clans.adminUpdate.updateClan', () => prisma.clan.update({
        where: { id: req.params.id },
        data: req.body,
      }));

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  adminDelete: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      if (!isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;

      // Disband atomically, preserving clan history and the members themselves.
      await prisma.$transaction(async (tx) => {
        await traced('clans.adminDelete.updateClan', () => tx.clan.update({
          where: {
            id,
            deletedAt: null,
          },
          data: {
            deletedAt: new Date(),
            masterId: null,
            participateInClanWar: false,
          },
          select: { id: true },
        }));

        await traced('clans.adminDelete.removeMembers', () => tx.brute.updateMany({
          where: { clanId: id },
          data: {
            clanId: null,
            clanRoleId: null,
          },
        }));

        await traced('clans.adminDelete.removeJoinRequests', () => tx.brute.updateMany({
          where: { wantToJoinClanId: id },
          data: { wantToJoinClanId: null },
        }));

        await traced('clans.adminDelete.deleteRoles', () => tx.clanRole.deleteMany({
          where: { clanId: id },
        }));
      });

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
  getRoles: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response<ClanGetRolesResponse>,
  ) => {
    try {
      if (!req.params.id || !isUuid(req.params.id)) {
        throw new MissingElementError('Missing clan id');
      }

      const roles = await prisma.clanRole.findMany({
        where: { clanId: req.params.id },
        include: {
          brutes: {
            select: { id: true },
          },
        },
      });

      const rolesWithCount = roles.map((role) => ({
        ...role,
        memberCount: role.brutes.length,
      }));

      res.status(200).send(rolesWithCount);
    } catch (error) {
      sendError(res, error);
    }
  },
  createRole: (prisma: PrismaClient) => async (
    req: Request<{ id: string }, unknown, ClanCreateRoleRequest>,
    res: Response<ClanCreateRoleResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingClanId', user));
      }

      const { id } = req.params;
      const { name, permissions } = req.body;

      if (!name || typeof name !== 'string') {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (name.length > 50) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      if (permissions !== undefined && !isClanPermissionList(permissions)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      const role = await prisma.$transaction(async (tx) => {
        const clan = await getClanRoleActors(tx, id, user);

        if (!clan.brutes.some((brute) => canManageClanRole(
          brute, clan, ClanPermission.canCreateRoles, permissions ?? [],
        ))) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        return tx.clanRole.create({
          data: {
            clanId: id,
            name,
            permissions,
          },
          select: {
            id: true,
            clanId: true,
            name: true,
            permissions: true,
          },
        });
      });

      res.status(200).send(role);
    } catch (error) {
      sendError(res, error);
    }
  },
  updateRole: (prisma: PrismaClient) => async (
    req: Request<{ id: string; roleId: string }, unknown, ClanUpdateRoleRequest>,
    res: Response<ClanUpdateRoleResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.roleId
        || !isUuid(req.params.roleId)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { id, roleId } = req.params;

      const { name, permissions } = req.body;

      if ((name !== undefined && (typeof name !== 'string' || name.length > 50))
        || (permissions !== undefined && !isClanPermissionList(permissions))) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      const role = await prisma.$transaction(async (tx) => {
        const clan = await getClanRoleActors(tx, id, user);

        if (!clan.brutes.some(
          (brute) => hasPermission(brute, clan, ClanPermission.canCreateRoles),
        )) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const currentRole = await tx.clanRole.findUnique({
          where: {
            id: roleId,
            clanId: id,
          },
          select: {
            id: true,
            permissions: true,
          },
        });

        if (!currentRole) {
          throw new NotFoundError(translate('unauthorized', user));
        }

        const isMaster = clan.brutes.some((brute) => brute.id === clan.masterId);
        const holdsRole = clan.brutes.some((brute) => brute.clanRole?.id === currentRole.id);
        const required = [...currentRole.permissions, ...(permissions ?? [])];

        if ((!isMaster && holdsRole) || !clan.brutes.some((brute) => canManageClanRole(
          brute, clan, ClanPermission.canCreateRoles, required,
        ))) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        return tx.clanRole.update({
          where: {
            id: currentRole.id,
            clanId: id,
          },
          data: {
            name,
            permissions,
          },
          select: {
            id: true,
            clanId: true,
            name: true,
            permissions: true,
          },
        });
      });

      res.status(200).send(role);
    } catch (error) {
      sendError(res, error);
    }
  },
  deleteRole: (prisma: PrismaClient) => async (
    req: Request<{ id: string; roleId: string }>,
    res: Response<ClanDeleteRoleResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.roleId
        || !isUuid(req.params.roleId)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { id, roleId } = req.params;

      await prisma.$transaction(async (tx) => {
        const clan = await getClanRoleActors(tx, id, user);

        if (!clan.brutes.some((brute) => brute.id === clan.masterId)) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        // If the role is outside the clan, the delete fails and rolls back unassignment.
        await tx.brute.updateMany({
          where: { clanRoleId: roleId },
          data: { clanRoleId: null },
        });

        await tx.clanRole.delete({
          where: {
            id: roleId,
            clanId: id,
          },
        });
      });

      res.status(200).send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  assignRoleBatch: (prisma: PrismaClient) => async (
    req: Request<{ id: string; roleId: string }, unknown, { bruteIds: string[] }>,
    res: Response<ClanAssignRoleResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id) || !req.params.roleId || !isUuid(req.params.roleId)
        || !req.body.bruteIds || !Array.isArray(req.body.bruteIds)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { id, roleId } = req.params;
      const { bruteIds } = req.body;

      if (!bruteIds.every((bruteId) => typeof bruteId === 'string' && isUuid(bruteId))) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      await prisma.$transaction(async (tx) => {
        const clan = await getClanRoleActors(tx, id, user);

        if (!clan.brutes.some(
          (brute) => hasPermission(brute, clan, ClanPermission.canChangeRoles),
        )) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const role = await tx.clanRole.findUnique({
          where: {
            id: roleId,
            clanId: id,
          },
          select: { permissions: true },
        });

        if (!role) {
          throw new NotFoundError(translate('unauthorized', user));
        }

        const targetFilter = {
          id: { in: bruteIds },
          clanId: id,
          deletedAt: null,
        };

        const targets = await tx.brute.findMany({
          where: targetFilter,
          select: {
            clanRole: {
              select: {
                clanId: true,
                permissions: true,
              },
            },
          },
        });

        if (targets.length !== bruteIds.length) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }

        // Replacing an assignment also revokes the target's current permissions.
        const required = [
          ...role.permissions,
          ...targets.flatMap(({ clanRole }) => (
            clanRole?.clanId === clan.id ? clanRole.permissions : []
          )),
        ];

        if (!clan.brutes.some((brute) => canManageClanRole(
          brute, clan, ClanPermission.canChangeRoles, required,
        ))) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const { count } = await tx.brute.updateMany({
          where: targetFilter,
          data: { clanRoleId: roleId },
        });

        if (count !== targets.length) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }
      });

      res.status(200).send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  removeRole: (prisma: PrismaClient) => async (
    req: Request<{ id: string; bruteId: string; roleId: string }>,
    res: Response<ClanRemoveRoleResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      if (!req.params.id
        || !isUuid(req.params.id)
        || !req.params.bruteId
        || !isUuid(req.params.bruteId)
        || !req.params.roleId
        || !isUuid(req.params.roleId)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const {
        id, bruteId, roleId,
      } = req.params;

      await prisma.$transaction(async (tx) => {
        const clan = await getClanRoleActors(tx, id, user);

        if (!clan.brutes.some(
          (brute) => hasPermission(brute, clan, ClanPermission.canChangeRoles),
        )) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        const role = await tx.clanRole.findUnique({
          where: {
            id: roleId,
            clanId: id,
          },
          select: { permissions: true },
        });

        if (!role) {
          throw new NotFoundError(translate('unauthorized', user));
        }

        if (!clan.brutes.some((brute) => canManageClanRole(
          brute, clan, ClanPermission.canChangeRoles, role.permissions,
        ))) {
          throw new ForbiddenError(translate('unauthorized', user));
        }

        await tx.brute.update({
          where: {
            id: bruteId,
            clanId: id,
            clanRoleId: roleId,
            deletedAt: null,
          },
          data: { clanRoleId: null },
        });
      });

      res.status(200).send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  transferOwnership: (prisma: PrismaClient) => async (
    req: Request<ClanTransferOwnershipRequest>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req, { admin: true });

      if (!isUuid(req.params.brute) || !isUuid(req.params.id)) {
        throw new InvalidAPIUseError(user, translate('missingParameters', user));
      }

      const { brute: bruteId, id: clanId } = req.params;

      const brute = await traced('clans.transferOwnership.findBrute', () => prisma.brute.findFirst({
        where: {
          id: bruteId,
          deletedAt: null,
        },
        select: {
          id: true,
          clanId: true,
        },
      }));

      if (!brute) {
        throw new NotFoundError(translate('bruteNotFound', user));
      }

      // Disallow if the brute is in a clan
      if (brute.clanId) {
        throw new ExpectedError(translate('unauthorized', user));
      }

      const clan = await traced('clans.transferOwnership.findClan', () => prisma.clan.findFirst({
        where: {
          id: clanId,
          deletedAt: null,
        },
        select: {
          id: true,
          masterId: true,
        },
      }));

      if (!clan) {
        throw new NotFoundError(translate('clanNotFound', user));
      }

      await prisma.$transaction(async (tx) => {
        await lockClan(tx, clanId);

        // Add brute to clan and make it master
        await traced('clans.transferOwnership.updateBrute', () => tx.brute.update({
          where: {
            id: bruteId,
            clanId: null,
            deletedAt: null,
          },
          data: {
            clanId,
            clanRoleId: null,
          },
          select: { id: true },
        }));

        await traced('clans.transferOwnership.updateClan', () => tx.clan.update({
          where: {
            id: clanId,
            deletedAt: null,
          },
          data: { masterId: bruteId },
          select: { id: true },
        }));
      });

      res.status(200).send({ message: 'ok' });
    } catch (error) {
      sendError(res, error);
    }
  },
};

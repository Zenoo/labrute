import { readTitleProgress } from './Achievements.js';
import {
  AchievementData, BanBrowserRequest, BanFingerprintRequest, BanReason,
  CalculatedLevelUpStats, EditSharedBrowserRequest, ExpectedError,
  ForbiddenError,
  GetSharedBrowserResponse,
  InvalidAPIUseError,
  KnownFingerprintAddRequest,
  KnownFingerprintListResponse,
  KnownFingerprintRemoveRequest,
  LimitError,
  MissingElementError,
  Modifiers,
  NotFoundError,
  UnbanBrowserRequest,
  UnbanFingerprintRequest,
  UserBannedListResponse,
  UserDeleteAccountRequest,
  UserGetAdminRequest,
  UserGetAdminResponse, UserGetNextModifiersResponse, UserGetProfileResponse,
  UserRelatedAccountsResponse,
  UserGiveItemRequest,
  UserStatsGetRequest,
  UserStatsGetResponse,
  UserTransferBruteRequest,
  UserUpdateSettingsRequest,
  UsersAdminUpdateRequest,
  UsersAdminUpdateRolesRequest,
  UsersAuthenticateRequest,
  UsersAuthenticateResponse,
  UsersBanRequest,
  UsersUnbanRequest,
  Version,
  getFightsLeft,
  getMaxFightsPerDay,
  getTieredSkills,
  isUuid,
  parseAppealCode,
} from '@labrute/core';
import {
  Achievement, UserLevelUpStat,
  Lang, PrismaClient,
  StatsGranularity, UserLogType,
} from '@labrute/prisma';
import dayjs from 'dayjs';
import type { Request, Response } from 'express';
import fetch from 'node-fetch';
import { DISCORD, GLOBAL } from '../context.js';
import { dailyJob } from '../dailyJob.js';
import {
  clearSessionCookie, hasRecentSession, revokeAccountSession, revokeSession,
} from '../utils/session.js';
import { ServerState } from '../utils/ServerState.js';
import { auth } from '../utils/auth.js';
import { readAdminRoles, readUserAdminUpdate } from '../utils/adminWriteValidation.js';
import { createUserLog } from '../utils/createUserLog.js';
import { verifyFingerprintEvent, registerFingerprintIdentity } from '../utils/fingerprintEvent.js';
import { recordAccountObservation } from '../utils/accountObservations.js';
import { editSharedBrowserExemptions, setIdentifierRestriction } from '../utils/identifierSanctions.js';
import { ilike } from '../utils/ilike.js';
import { sendError } from '../utils/sendError.js';
import { authenticatedUserSelect, toAuthenticatedUser } from '../utils/user/authenticatedUser.js';
import { BadRequestError, RecentSignInRequiredError } from '../utils/requestValidation.js';
import { ALL_TIME_STATS_DATE } from '../utils/stats/computeDailyStats.js';
import { traced } from '../utils/trace.js';
import { translate } from '../utils/translate.js';
import { banUser } from '../utils/user/banUser.js';
import { lockMultipleAccountPolicy } from '../utils/multipleAccountPolicyLock.js';
import { unbanUser } from '../utils/user/unbanUser.js';
import { deleteBrutes } from '../utils/user/deleteUserBrutes.js';
import { lock } from '../utils/lock.js';
import { lockAccountSanction } from '../utils/user/accountSanctionLock.js';
import { findRelatedAccounts } from '../utils/relatedAccounts.js';

const formatLevelUpStats = (rows: Pick<UserLevelUpStat, 'choiceType' | 'choice' | 'offered' | 'picked'>[]) => {
  const result: CalculatedLevelUpStats = {
    pet: {},
    weapon: {},
    skill: {},
    stats: {},
  };

  for (const {
    choiceType, choice, offered, picked,
  } of rows) {
    result[choiceType][choice] = {
      offered,
      picked,
    };
  }

  return result;
};

export const Users = {
  get: (prisma: PrismaClient) => async (
    req: Request<UserGetAdminRequest>,
    res: Response<UserGetAdminResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.params.identifier) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      const parsedAppeal = parseAppealCode(req.params.identifier);

      const identifier = parsedAppeal?.userId
        ?? req.params.identifier.trim();

      const isId = isUuid(identifier);

      const user = await traced('users.get.getUser', () => prisma.user.findFirst({
        omit: {
          fingerprints: true,
          browserIds: true,
          ips: true,
          sharedBrowserId: true,
        },
        where: parsedAppeal?.reference !== undefined
          ? { appealReference: parsedAppeal.reference } : {
            id: isId ? identifier.toLowerCase() : undefined,
            name: !isId ? ilike(identifier) : undefined,
          },
        include: {
          achievements: {
            select: {
              count: true,
              name: true,
            },
          },
          brutes: {
            select: {
              id: true,
              name: true,
              deletedAt: true,
              deletionReason: true,
            },
          },
        },
      }));

      if (!user) {
        throw new NotFoundError(translate('userNotFound', authed));
      }

      // Merge achievements with same name
      const mergedAchievements = user.achievements.reduce((acc, achievement) => {
        const existingAchievement = acc.find((a) => a.name === achievement.name);

        if (existingAchievement) {
          // Display the highest count for some achievements
          if (AchievementData[achievement.name].max) {
            existingAchievement.count = Math.max(
              existingAchievement.count,
              achievement.count,
            );
          } else {
            existingAchievement.count += achievement.count;
          }
        } else {
          acc.push(achievement);
        }

        return acc;
      }, [] as Pick<Achievement, 'count' | 'name'>[]);

      // List other users with the same identifier (name)
      const duplicates = isId || parsedAppeal?.reference !== undefined
        ? [] : await traced('users.get.findDuplicates', () => prisma.user.findMany({
          where: {
            name: ilike(identifier),
            id: { not: user.id },
          },
          select: {
            id: true,
            name: true,
            bannedAt: true,
            banReason: true,
          },
        }));

      const securityHistory = await traced('users.get.securityHistory', () => prisma.securityAction.findMany({
        where: {
          subjectType: 'account',
          subjectId: user.id,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 25,
      }));

      // BANNED logs predate the structured sanction audit. They preserve dates, not actors/reasons.
      const banHistory = await traced('users.get.banHistory', () => prisma.userLog.findMany({
        where: {
          userId: user.id,
          type: UserLogType.BANNED,
        },
        select: {
          id: true,
          date: true,
        },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        take: 25,
      }));

      res.send({
        securityHistory,
        banHistory,
        duplicates,
        user: {
          ...user,
          achievements: mergedAchievements,
        },
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  relatedAccounts: (prisma: PrismaClient) => async (
    req: Request<{ userId: string }>, res: Response<UserRelatedAccountsResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      res.send(await findRelatedAccounts(
        prisma, req.params.userId, req.query.cursor, req.query.relations,
      ));
    } catch (error) {
      sendError(res, error);
    }
  },
  authenticate: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UsersAuthenticateRequest>,
    res: Response<UsersAuthenticateResponse>,
  ) => {
    try {
      let authResult: Awaited<ReturnType<typeof auth>>;

      try {
        if (typeof req.body.eventId !== 'string') {
          throw new ExpectedError('Invalid event ID');
        }

        const { fingerprint } = verifyFingerprintEvent(req.body.eventId, req);

        authResult = await auth(prisma, req, {
          skipFingerprintCheck: true,
        });

        if (!authResult.fingerprints.includes(fingerprint)) {
          await registerFingerprintIdentity(prisma, authResult.id, fingerprint);
        }

        await recordAccountObservation(prisma, authResult.id, req);
      } catch (_error) {
        await revokeSession(prisma, req, res);

        res.send({
          modifiers: await ServerState.getModifiers(prisma),
          currentEvent: await ServerState.getCurrentEvent(prisma),
          version: Version,
        });

        return;
      }

      const user = await traced('users.authenticate.getUser', () => prisma.user.findFirst({
        where: { id: authResult.id },
        select: authenticatedUserSelect,
      }));

      if (!user) {
        throw new Error('User not found');
      }

      res.send({
        user: toAuthenticatedUser(user),
        modifiers: await ServerState.getModifiers(prisma),
        currentEvent: await ServerState.getCurrentEvent(prisma),
        version: Version,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  runDailyJob: (prisma: PrismaClient) => async (req: Request, res: Response) => {
    try {
      await auth(prisma, req, { admin: true });

      await dailyJob(prisma)().catch((error: Error) => {
        DISCORD().sendError(error);
      });

      res.send({ message: 'Job run' });
    } catch (error) {
      sendError(res, error);
    }
  },
  changeLanguage: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { lang: Lang }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      await traced('users.changeLanguage.updateUserLang', () => prisma.user.update({
        where: {
          id: user.id,
        },
        data: {
          lang: req.body.lang,
        },
        select: { id: true },
      }));

      res.send({ message: 'Language changed' });
    } catch (error) {
      sendError(res, error);
    }
  },
  changeFightSpeed: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { fightSpeed: number }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      const { fightSpeed } = req.body;

      if (![1, 2].includes(fightSpeed)) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      await traced('users.changeFightSpeed.updateUserFightSpeed', () => prisma.user.update({
        where: {
          id: user.id,
        },
        data: {
          fightSpeed: req.body.fightSpeed,
        },
        select: { id: true },
      }));

      res.send({ message: 'Fight speed changed' });
    } catch (error) {
      sendError(res, error);
    }
  },
  toggleBackgroundMusic: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { backgroundMusic: boolean }>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      const { backgroundMusic } = req.body;

      if (typeof backgroundMusic !== 'boolean') {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      await traced('users.toggleBackgroundMusic.updateUserBackgroundMusic', () => prisma.user.update({
        where: {
          id: user.id,
        },
        data: {
          backgroundMusic: req.body.backgroundMusic,
        },
        select: { id: true },
      }));

      res.send({ message: 'Background music changed' });
    } catch (error) {
      sendError(res, error);
    }
  },
  adminUpdate: (prisma: PrismaClient) => async (
    req: Request<{ id: string }, unknown, UsersAdminUpdateRequest>,
    res: Response,
  ) => {
    try {
      const { params: { id } } = req;

      const authed = await auth(prisma, req, { admin: true });

      if (!isUuid(id)) {
        throw new InvalidAPIUseError(authed, translate('noIDProvided', authed));
      }

      const data = readUserAdminUpdate(req.body);

      await traced('users.adminUpdate.updateAccount', () => prisma.$transaction(async (tx) => {
        const user = await lock.User(tx, id);

        if (!user) {
          throw new NotFoundError(translate('userNotFound', authed));
        }

        if (Object.keys(data.user).length) {
          await tx.user.update({
            where: { id: user.id },
            data: data.user,
            select: { id: true },
          });
        }

        // Update achievements
        for (const achievement of data.achievements) {
          if (achievement.count === 0) {
            await traced('users.adminUpdate.deleteAchievement', () => tx.achievement.deleteMany({
              where: {
                userId: user.id,
                name: achievement.name,
              },
            }));
          } else {
            const existingAchievement = await traced('users.adminUpdate.getExistingAchievement', () => tx.achievement.findFirst({
              where: {
                userId: user.id,
                name: achievement.name,
              },
              select: {
                id: true,
              },
            }));

            if (existingAchievement) {
              await traced('users.adminUpdate.updateAchievement', () => tx.achievement.update({
                where: {
                  id: existingAchievement.id,
                },
                data: {
                  count: achievement.count,
                },
              }));
            } else {
              await traced('users.adminUpdate.createAchievement', () => tx.achievement.create({
                data: {
                  userId: user.id,
                  name: achievement.name,
                  count: achievement.count,
                },
              }));
            }
          }
        }
      }));

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  adminUpdateRoles: (prisma: PrismaClient) => async (
    req: Request<{ id: string }, unknown, UsersAdminUpdateRolesRequest>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!isUuid(req.params.id)) {
        throw new InvalidAPIUseError(authed, translate('noIDProvided', authed));
      }

      const id = req.params.id.toLowerCase();
      const roles = readAdminRoles(req.body);

      await traced('users.adminUpdateRoles.updateRoles', () => prisma.$transaction(async (tx) => {
        await lockMultipleAccountPolicy(tx);

        const users = await lock.Users(tx, [authed.id, id], ['admin', 'moderator', 'bannedAt']);
        const actor = users.find((account) => account.id === authed.id);

        if (!actor?.admin || actor.bannedAt) {
          throw new ForbiddenError(translate('unauthorized', authed));
        }

        const user = users.find((account) => account.id === id);

        if (!user) {
          throw new NotFoundError(translate('userNotFound', authed));
        }

        if (user.admin === roles.admin && user.moderator === roles.moderator) {
          return;
        }

        await tx.user.update({
          where: { id },
          data: roles,
          select: { id: true },
        });

        await tx.securityAction.create({
          data: {
            subjectType: 'account',
            subjectId: id,
            userId: id,
            actorId: actor.id,
            action: 'role_change',
            reason: `Admin: ${user.admin} to ${roles.admin}. Moderator: ${user.moderator} to ${roles.moderator}.`,
          },
          select: { id: true },
        });
      }));

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  getProfile: (prisma: PrismaClient) => async (
    req: Request<{
      userId: string
    }>,
    res: Response<UserGetProfileResponse>,
  ) => {
    try {
      if (!req.params.userId) {
        throw new MissingElementError('No user ID provided');
      }

      if (!isUuid(req.params.userId)) {
        throw new ExpectedError('Invalid user ID');
      }

      const user = await traced('users.getProfile.getUser', () => prisma.user.findFirst({
        where: {
          id: req.params.userId,
          bannedAt: null,
        },
        select: {
          id: true,
          name: true,
          gold: true,
          lang: true,
          lastSeen: true,
          brutes: {
            select: {
              id: true,
              xp: true,
              name: true,
              gender: true,
              level: true,
              pupilsCount: true,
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
              body: true,
              colors: true,
              ranking: true,
              skills: true,
              weapons: true,
              pets: true,
              eventId: true,
            },
            where: {
              deletedAt: null,
            },
            orderBy: [
              { ranking: 'asc' },
              { level: 'desc' },
            ],
          },
          favoriteFights: {
            select: {
              id: true,
              date: true,
              fighters: true,
              brute1: {
                select: {
                  id: true,
                  name: true,
                },
              },
              brute2: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      }));

      if (!user) {
        throw new NotFoundError(translate('userNotFound'));
      }

      const mergedAchievements = await readTitleProgress(prisma, { userId: user.id });

      res.send({
        ...user,
        achievements: mergedAchievements,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  getStats: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UserStatsGetRequest>,
    res: Response<UserStatsGetResponse<UserStatsGetRequest>>,
  ) => {
    try {
      const {
        userId, month, year, bruteId,
      } = req.body ?? {};

      if (!userId) {
        throw new MissingElementError(translate('missingParameters'));
      }

      if (!isUuid(userId)
        || (bruteId !== undefined && !isUuid(bruteId))
        || (year !== undefined && (!Number.isInteger(year) || year < 1000 || year > 9999))
        || (month !== undefined && (!Number.isInteger(month) || month < 0 || month > 11
          || year === undefined))) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      const user = await traced('users.getStats.getUser', () => prisma.user.findFirst({
        where: {
          id: userId,
        },
        select: {
          id: true,
          name: true,
          lang: true,
          brutes: {
            where: {
              deletedAt: null,
            },
            select: {
              id: true,
              name: true,
              gender: true,
              body: true,
              colors: true,
            },
          },
        },
      }));

      if (!user) {
        throw new NotFoundError(translate('userNotFound'));
      }

      const today = dayjs.utc().startOf('day');
      let granularity: StatsGranularity = StatsGranularity.allTime;
      let rollupDate = ALL_TIME_STATS_DATE;
      let start = today.subtract(364, 'days');
      let end = today;

      if (year !== undefined) {
        const period = month === undefined ? 'year' : 'month';
        const selected = today.startOf('year').year(year).month(month ?? 0);

        granularity = period === 'year' ? StatsGranularity.yearly : StatsGranularity.monthly;
        start = selected.startOf(period);
        end = selected.endOf(period);
        rollupDate = start.toDate();
      }

      // Each entity has at most one daily row per date and one rollup at the requested date.
      const rollup = {
        date: rollupDate,
        granularity,
      };

      const where = {
        OR: [
          {
            granularity: StatsGranularity.daily,
            date: {
              gte: start.toDate(),
              lte: end.toDate(),
            },
          },
          rollup,
        ],
      };

      const selectLevelUp = {
        choiceType: true,
        choice: true,
        offered: true,
        picked: true,
      } as const;

      if (bruteId !== undefined) {
        const brute = user.brutes.find(({ id }) => id === bruteId.toLowerCase());

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', user));
        }

        // Recheck the association in both reads in case the brute changes owners.
        const scope = {
          bruteId: brute.id,
          brute: {
            userId: user.id,
            deletedAt: null,
          },
        };

        const stats = await traced('users.getStats.getStats', () => prisma.bruteStats.findMany({
          where: {
            ...scope,
            ...where,
          },
          orderBy: { date: 'desc' },
        }));

        const current = stats.find((stat) => stat.granularity === granularity);

        const levelUp = current ? await traced('users.getStats.getLevelUpStats', () => (
          prisma.bruteLevelUpStat.findMany({
            where: {
              ...scope,
              ...rollup,
            },
            select: selectLevelUp,
          })
        )) : [];

        res.send({
          user,
          daily: stats.filter((stat) => stat.granularity === StatsGranularity.daily),
          current: current ? {
            ...current,
            levelUp: formatLevelUpStats(levelUp),
          } : undefined,
        });

        return;
      }

      const stats = await traced('users.getStats.getStats', () => prisma.userStats.findMany({
        where: {
          userId: user.id,
          ...where,
        },
        orderBy: { date: 'desc' },
      }));

      const current = stats.find((stat) => stat.granularity === granularity);

      const levelUp = current ? await traced('users.getStats.getLevelUpStats', () => (
        prisma.userLevelUpStat.findMany({
          where: {
            userId: user.id,
            ...rollup,
          },
          select: selectLevelUp,
        })
      )) : [];

      res.send({
        user,
        daily: stats.filter((stat) => stat.granularity === StatsGranularity.daily),
        current: current ? {
          ...current,
          levelUp: formatLevelUpStats(levelUp),
        } : undefined,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  isDoneForToday: (prisma: PrismaClient) => async (
    req: Request<{ userId: string }>,
    res: Response<boolean>,
  ) => {
    try {
      if (!isUuid(req.params.userId)) {
        throw new BadRequestError('Invalid user ID');
      }

      const brutes = await traced('users.isDoneForToday.getBrutes', () => prisma.brute.findMany({
        where: {
          userId: req.params.userId,
          deletedAt: null,
        },
        select: {
          id: true,
          lastFight: true,
          fightsLeft: true,
          skills: true,
          eventId: true,
        },
      }));

      if (!brutes.length) {
        throw new NotFoundError('No brutes found');
      }

      const modifiers = await ServerState.getModifiers(prisma);

      const isDoneForToday = brutes.every(
        (brute) => getFightsLeft({
          ...brute,
          skills: getTieredSkills(brute, modifiers),
        }) === 0,
      );

      res.send(isDoneForToday);
    } catch (error) {
      sendError(res, error);
    }
  },
  getDinoRpgRewards: (prisma: PrismaClient) => async (
    req: Request,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req);

      const user = await traced('users.getDinoRpgRewards.getUser', () => prisma.user.findFirst({
        where: { id: authed.id },
        select: {
          dinorpgDone: true,
        },
      }));

      if (!user) {
        throw new Error('User not found');
      }

      if (user.dinorpgDone && dayjs.utc().isSame(dayjs.utc(user.dinorpgDone), 'day')) {
        throw new LimitError(translate('alreadyClaimed', authed));
      }

      const dinoRpgResponse = await fetch(`${GLOBAL.config.dinoRpgUrl}/api/v1/eternaltwin/${authed.id}`);
      const data = await dinoRpgResponse.text();

      if (!dinoRpgResponse.ok || (data !== 'true' && data !== 'false')) {
        if (data.includes('doesn\'t exist.')) {
          throw new NotFoundError(translate('noDinoRpgAccount', authed));
        }

        if (data.includes('404 Not Found')) {
          throw new NotFoundError(translate('dinoRpgServerDown', authed));
        }

        throw new ExpectedError(translate('dinoRpgServerDown', authed));
      }

      if (data !== 'true') {
        throw new ExpectedError(translate('needToUseEveryAction', authed));
      }

      const modifiers = await ServerState.getModifiers(prisma);

      await prisma.$transaction(async (tx) => {
        const now = dayjs.utc();
        const today = now.startOf('day').toDate();
        const tomorrow = now.add(1, 'day').startOf('day').toDate();

        const { count } = await traced('users.getDinoRpgRewards.claim', () => tx.user.updateMany({
          where: {
            id: authed.id,
            OR: [{ dinorpgDone: null }, { dinorpgDone: { lt: today } }],
          },
          data: { dinorpgDone: now.toDate() },
        }));

        if (!count) {
          throw new LimitError(translate('alreadyClaimed', authed));
        }

        // Lock in a consistent order and read current counters after concurrent fights settle.
        const brutes = await lock.OwnedBrutes(tx, authed.id, [
          'skills',
          'lastFight',
          'fightsLeft',
          'eventId',
        ]);

        for (const brute of brutes) {
          const { lastFight } = brute;
          const foughtToday = lastFight && lastFight >= today && lastFight < tomorrow;

          const allowance = foughtToday ? brute.fightsLeft : getMaxFightsPerDay({
            ...brute,
            skills: getTieredSkills(brute, modifiers),
          });

          await traced('users.getDinoRpgRewards.updateBrute', () => tx.brute.update({
            where: { id: brute.id },
            data: {
              fightsLeft: allowance + 1,
              lastFight: today,
            },
            select: { id: true },
          }));
        }
      });

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  ban: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UsersBanRequest>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      // Only Eternaltwin can create a ban that an account enable event can lift.
      if (!isUuid(req.body.userId) || !req.body.reason
        || req.body.reason === BanReason.ETERNALTWIN_DISABLED) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      await banUser(
        prisma,
        req.body.userId,
        req.body.reason,
        authed,
      );

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  unban: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UsersUnbanRequest>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!isUuid(req.body.userId)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      await unbanUser(prisma, req.body.userId, authed);

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  bannedList: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<UserBannedListResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const users = await traced('users.bannedList.getUsers', () => prisma.user.findMany({
        where: {
          bannedAt: { not: null },
        },
        select: {
          id: true,
          name: true,
          bannedAt: true,
          banReason: true,
        },
      }));

      res.send(users);
    } catch (error) {
      sendError(res, error);
    }
  },
  getNextModifiers: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<UserGetNextModifiersResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      res.send(await ServerState.getNextModifiers(prisma));
    } catch (error) {
      sendError(res, error);
    }
  },
  setNextModifiers: (prisma: PrismaClient) => async (
    req: Request<never, unknown, { modifiers: Modifiers }>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      const { modifiers } = req.body;

      if (!modifiers) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      await ServerState.setNextModifiers(prisma, modifiers);

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  toggleFollow: (prisma: PrismaClient) => async (
    req: Request<{ bruteId: string }>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req);

      if (!isUuid(req.params.bruteId)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      const user = await traced('users.toggleFollow.getUser', () => prisma.user.findFirst({
        where: { id: authed.id },
        select: { following: { select: { id: true } } },
      }));

      if (!user) {
        throw new Error(translate('userNotFound', user));
      }

      if (user.following.some((brute) => brute.id === req.params.bruteId)) {
        // Unfollow
        await traced('users.toggleFollow.unfollow', () => prisma.user.update({
          where: { id: authed.id },
          data: {
            following: {
              disconnect: {
                id: req.params.bruteId,
              },
            },
          },
        }));
      } else {
        // Follow
        await traced('users.toggleFollow.follow', () => prisma.user.update({
          where: { id: authed.id },
          data: {
            following: {
              connect: {
                id: req.params.bruteId,
              },
            },
          },
        }));
      }

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  updateSettings: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UserUpdateSettingsRequest>,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      const {
        fightSpeed,
        backgroundMusic,
        displayVersusPage,
        alwaysDisplayScrubber,
        displayOpponentDetails,
      } = req.body;

      if (![1, 2].includes(fightSpeed) || typeof backgroundMusic !== 'boolean' || typeof displayVersusPage !== 'boolean' || typeof displayOpponentDetails !== 'boolean' || typeof alwaysDisplayScrubber !== 'boolean') {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      await traced('users.updateSettings.updateUser', () => prisma.user.update({
        where: {
          id: user.id,
        },
        data: {
          fightSpeed,
          backgroundMusic,
          displayVersusPage,
          alwaysDisplayScrubber,
          displayOpponentDetails,
        },
        select: { id: true },
      }));

      res.send({ message: 'Settings updated' });
    } catch (error) {
      sendError(res, error);
    }
  },
  disconnect: (prisma: PrismaClient) => async (
    req: Request,
    res: Response,
  ) => {
    try {
      const userId = await revokeSession(prisma, req, res);

      if (userId) {
        createUserLog(prisma, {
          type: UserLogType.DISCONNECT,
          userId,
        });
      }

      res.send({ message: 'Disconnected' });
    } catch (error) {
      sendError(res, error);
    }
  },
  deleteAccount: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UserDeleteAccountRequest>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req);

      const requestedId = req.body?.id;

      if (requestedId !== undefined && !authed.admin) {
        throw new ForbiddenError(translate('unauthorized', authed));
      }

      if (requestedId !== undefined && !isUuid(requestedId)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      const userId = (requestedId ?? authed.id).toLowerCase();

      await traced('users.deleteAccount', () => prisma.$transaction(async (tx) => {
        await lockAccountSanction(tx, userId);

        // Keep authorization, session rotation and target ownership stable through the delete.
        const fields = [
          'admin', 'bannedAt', 'banReason', 'createdAt',
        ] as const;

        const accounts = authed.id === userId
          ? [await lock.User(tx, userId, fields)]
          : await lock.Users(tx, [authed.id, userId], fields);

        const actor = accounts.find((account) => account?.id === authed.id);

        if (!actor || actor.bannedAt || (requestedId !== undefined && !actor.admin)) {
          throw new ForbiddenError(translate('unauthorized', authed));
        }

        if (!await hasRecentSession(tx, req, actor.id)) {
          throw new RecentSignInRequiredError(translate('deleteAccountSignInRequired', authed));
        }

        const user = accounts.find((account) => account?.id === userId);

        if (!user) {
          throw new NotFoundError(translate('userNotFound', authed));
        }

        if (user.bannedAt && user.banReason === 'account_deleted') {
          return;
        }

        if (dayjs.utc().isSame(dayjs.utc(user.createdAt), 'day')) {
          throw new ForbiddenError(translate('cannotDeleteSameDay', authed));
        }

        const brutes = await traced('users.deleteAccount.getBrutes', () => tx.brute.findMany({
          where: {
            userId,
            deletedAt: null,
          },
          select: {
            id: true,
            clanId: true,
            level: true,
            ranking: true,
            ascensions: true,
            masterOfClan: { select: { id: true } },
          },
        }));

        await deleteBrutes(tx, brutes);
        await tx.user.update({
          where: { id: user.id },
          data: {
            bannedAt: new Date(),
            banReason: 'account_deleted',
          },
          select: { id: true },
        });

        await revokeAccountSession(tx, user.id);
        await tx.userLog.create({
          data: {
            type: UserLogType.DELETED,
            userId: user.id,
          },
          select: { id: true },
        });
      }, { timeout: 30000 }));

      if (userId === authed.id) {
        clearSessionCookie(res);
      }

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  transferBrute: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UserTransferBruteRequest>,
    res: Response,
  ) => {
    try {
      const authed = await auth(prisma, req);

      const { bruteId, targetUserId } = req.body;

      if (!isUuid(bruteId) || !isUuid(targetUserId)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      if (targetUserId === authed.id) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      await prisma.$transaction(async (tx) => {
        const users = await lock.Users(tx, [authed.id, targetUserId], [
          'transferedBrutesCount',
          'fingerprints',
          'createdAt',
          'name',
          'bruteLimit',
          'bannedAt',
        ]);

        const brute = await traced('users.transferBrute.getBrute', () => tx.brute.findFirst({
          where: {
            id: bruteId,
            userId: authed.id,
            deletedAt: null,
          },
          select: {
            id: true,
            name: true,
          },
        }));

        if (!brute) {
          throw new NotFoundError(translate('bruteNotFound', authed));
        }

        const user = users.find(({ id }) => id === authed.id.toLowerCase());

        if (!user) {
          throw new NotFoundError(translate('userNotFound', authed));
        }

        if (user.transferedBrutesCount >= 1) {
          throw new LimitError(translate('transferLimitReached', authed));
        }

        const targetUser = users.find(({ id }) => id === targetUserId.toLowerCase());

        if (!targetUser || targetUser.bannedAt) {
          throw new NotFoundError(translate('userNotFound', authed));
        }

        if (!targetUser.fingerprints.some((fp) => user.fingerprints.includes(fp))) {
          throw new ForbiddenError(translate('targetUserWithoutSharedFingerprint', authed));
        }

        const targetBruteCount = await traced('users.transferBrute.countTargetBrutes', () => tx.brute.count({
          where: {
            userId: targetUser.id,
            deletedAt: null,
          },
        }));

        if (targetBruteCount >= targetUser.bruteLimit) {
          throw new LimitError(translate('targetUserBruteLimitReached', authed));
        }

        // Check if the user was created after the transfer method was implemented (2026-04-20)
        if (dayjs.utc(user.createdAt).isAfter(dayjs.utc('2026-04-20'))) {
          throw new ForbiddenError(translate('userCreatedAfterTransferImplementation', authed));
        }

        // Transfer brute
        const { count } = await traced('users.transferBrute.updateBrute', () => tx.brute.updateMany({
          where: {
            id: brute.id,
            userId: authed.id,
            deletedAt: null,
          },
          data: {
            userId: targetUser.id,
            favorite: false,
          },
        }));

        if (!count) {
          throw new NotFoundError(translate('bruteNotFound', authed));
        }

        // Transfer achievements related to the brute
        await traced('users.transferBrute.updateAchievements', () => tx.achievement.updateMany({
          where: {
            userId: authed.id,
            bruteId: brute.id,
          },
          data: {
            userId: targetUser.id,
          },
        }));

        // Transfer inventory items related to the brute
        await traced('users.transferBrute.updateInventoryItems', () => tx.inventoryItem.updateMany({
          where: {
            userId: authed.id,
            bruteId: brute.id,
          },
          data: {
            userId: targetUser.id,
          },
        }));

        // Increment transfer count
        await traced('users.transferBrute.incrementTransferCount', () => tx.user.update({
          where: { id: authed.id },
          data: {
            transferedBrutesCount: {
              increment: 1,
            },
          },
        }));
      });

      createUserLog(prisma, {
        type: UserLogType.TRANSFER_BRUTE,
        userId: authed.id,
        bruteId,
        targetUserId,
      });

      createUserLog(prisma, {
        type: UserLogType.RECEIVE_BRUTE,
        userId: targetUserId,
        bruteId,
        targetUserId: authed.id,
      });

      res.send({
        success: true,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  knownFingerprintsList: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<KnownFingerprintListResponse>,
  ) => {
    try {
      await auth(prisma, req, { admin: true });

      const knownFingerprints = await traced('users.knownFingerprintsList.getKnownFingerprints', () => prisma.knownFingerprint.findMany({
        orderBy: {
          createdAt: 'desc',
        },
      }));

      res.send(knownFingerprints);
    } catch (error) {
      sendError(res, error);
    }
  },
  addKnownFingerprint: (prisma: PrismaClient) => async (
    req: Request<never, unknown, KnownFingerprintAddRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.body.fingerprint) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      await ServerState.addKnownFingerprint(
        prisma,
        req.body.fingerprint,
        req.body.description,
      );

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  removeKnownFingerprint: (prisma: PrismaClient) => async (
    req: Request<never, unknown, KnownFingerprintRemoveRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.body.fingerprint) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      await ServerState.removeKnownFingerprint(prisma, req.body.fingerprint);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  getSharedBrowser: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response<GetSharedBrowserResponse>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!isUuid(req.params.id)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      const sharedBrowser = await prisma.sharedBrowser.findFirst({
        where: {
          id: req.params.id.toLowerCase(),
        },
        include: {
          exemptions: {
            include: {
              user: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
        },
      });

      const history = await prisma.securityAction.findMany({
        where: {
          subjectId: req.params.id.toLowerCase(),
          subjectType: { in: ['shared-browser', 'browser'] },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
      });

      if (!sharedBrowser && !history.length) {
        throw new NotFoundError(translate('sharedBrowserNotFound', authed));
      }

      res.send({
        id: req.params.id.toLowerCase(),
        description: sharedBrowser?.description ?? null,
        createdAt: sharedBrowser?.createdAt ?? history[history.length - 1]?.createdAt ?? new Date(),
        users: sharedBrowser?.exemptions.map((member) => member.user) ?? [],
        exemptions: sharedBrowser?.exemptions ?? [],
        history,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  editSharedBrowser: (prisma: PrismaClient) => async (
    req: Request<never, unknown, EditSharedBrowserRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!isUuid(req.body.id) || !Array.isArray(req.body.users)
        || !req.body.users.every((userId) => typeof userId === 'string' && isUuid(userId))) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      await editSharedBrowserExemptions(
        prisma, req.body.id, req.body.users, authed.id, req.body.description,
      );

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  deleteSharedBrowser: (prisma: PrismaClient) => async (
    req: Request<{ id: string }>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!isUuid(req.params.id)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      await editSharedBrowserExemptions(prisma, req.params.id, [], authed.id, 'Shared browser deleted', true);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  unbanFingerprint: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UnbanFingerprintRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.body.fingerprint) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      await setIdentifierRestriction(prisma, 'fingerprint', req.body.fingerprint, false, authed.id, req.body.reason);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  banFingerprint: (prisma: PrismaClient) => async (
    req: Request<never, unknown, BanFingerprintRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.body.fingerprint) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      await setIdentifierRestriction(prisma, 'fingerprint', req.body.fingerprint, true, authed.id, req.body.reason);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  unbanBrowser: (prisma: PrismaClient) => async (
    req: Request<never, unknown, UnbanBrowserRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.body.browserId) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      await setIdentifierRestriction(prisma, 'browser', req.body.browserId, false, authed.id, req.body.reason);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  banBrowser: (prisma: PrismaClient) => async (
    req: Request<never, unknown, BanBrowserRequest>,
    res: Response<{ success: boolean }>,
  ) => {
    try {
      const authed = await auth(prisma, req, { admin: true });

      if (!req.body.browserId) {
        throw new InvalidAPIUseError(authed, translate('missingParameters', authed));
      }

      await setIdentifierRestriction(prisma, 'browser', req.body.browserId, true, authed.id, req.body.reason);

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
  acceptTerms: (prisma: PrismaClient) => async (
    req: Request,
    res: Response,
  ) => {
    try {
      const user = await auth(prisma, req);

      await traced('users.acceptTerms.updateUser', () => prisma.user.update({
        where: {
          id: user.id,
        },
        data: {
          termsAccepted: true,
        },
        select: { id: true },
      }));

      res.send({ message: 'Terms accepted' });
    } catch (error) {
      sendError(res, error);
    }
  },
  giveItem: (prisma: PrismaClient) => async (
    req: Request<UserGiveItemRequest>,
    res: Response,
  ) => {
    try {
      const admin = await auth(prisma, req, { admin: true });

      const user = await prisma.user.findUnique({
        where: {
          id: req.body.id,
        },
        select: { id: true },
      });

      if (!user) {
        throw new InvalidAPIUseError(admin, translate('userNotFound', admin));
      }

      await traced('users.giveItem.upsertInventoryItem', () => prisma.inventoryItem.upsert({
        where: {
          type_userId: {
            type: req.body.item,
            userId: user.id,
          },
        },
        create: {
          type: req.body.item,
          count: 1,
          userId: user.id,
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
};

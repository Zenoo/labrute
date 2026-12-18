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
  RaretyOrder,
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
  UsersAuthenticateRequest,
  UsersAuthenticateResponse,
  UsersBanRequest,
  UsersUnbanRequest,
  Version,
  getFightsLeft,
  getTieredSkills,
  isUuid,
  parseAppealCode,
} from '@labrute/core';
import {
  Achievement,
  Lang, PrismaClient,
  StatsGranularity, UserLogType,
} from '@labrute/prisma';
import dayjs from 'dayjs';
import type { Request, Response } from 'express';
import fetch from 'node-fetch';
import { DISCORD, GLOBAL } from '../context.js';
import { dailyJob } from '../dailyJob.js';
import {
  clearSessionCookie, revokeAccountSession, revokeSession,
} from '../utils/session.js';
import { ServerState } from '../utils/ServerState.js';
import { auth } from '../utils/auth.js';
import { createUserLog } from '../utils/createUserLog.js';
import { verifyFingerprintEvent, registerFingerprintIdentity } from '../utils/fingerprintEvent.js';
import { recordAccountObservation } from '../utils/accountObservations.js';
import { editSharedBrowserExemptions, setIdentifierRestriction } from '../utils/identifierSanctions.js';
import { ilike } from '../utils/ilike.js';
import { sendError } from '../utils/sendError.js';
import { traced } from '../utils/trace.js';
import { translate } from '../utils/translate.js';
import { banUser } from '../utils/user/banUser.js';
import { lockMultipleAccountPolicy } from '../utils/multipleAccountPolicyLock.js';
import { unbanUser } from '../utils/user/unbanUser.js';
import { deleteBrutes } from '../utils/user/deleteUserBrutes.js';
import { findRelatedAccounts } from '../utils/relatedAccounts.js';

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
          authResult.fingerprints.push(fingerprint);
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
        include: {
          brutes: {
            where: {
              deletedAt: null,
            },
            orderBy: [
              { favorite: 'desc' },
              { createdAt: 'asc' },
            ],
          },
          following: {
            select: { id: true },
          },
          notifications: {
            where: { read: false },
          },
        },
      }));

      if (!user) {
        throw new Error('User not found');
      }

      res.send({
        user,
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

      if (!id) {
        throw new MissingElementError(translate('noIDProvided', authed));
      }

      const user = await traced('users.adminUpdate.getUser', () => prisma.user.findFirst({
        where: {
          id,
        },
      }));

      if (!user) {
        throw new NotFoundError(translate('userNotFound', authed));
      }

      // Update the user
      await traced('users.adminUpdate.updateUser', () => prisma.$transaction(async (tx) => {
        await lockMultipleAccountPolicy(tx);
        await tx.user.update({
          where: { id: user.id },
          data: req.body.user,
          select: { id: true },
        });
      }));

      // Update achievements
      for (const achievement of req.body.achievements) {
        if (achievement.count === 0) {
          await traced('users.adminUpdate.deleteAchievement', () => prisma.achievement.deleteMany({
            where: {
              userId: user.id,
              name: achievement.name,
            },
          }));
        } else {
          const existingAchievement = await traced('users.adminUpdate.getExistingAchievement', () => prisma.achievement.findFirst({
            where: {
              userId: user.id,
              name: achievement.name,
            },
            select: {
              id: true,
            },
          }));

          if (existingAchievement) {
            await traced('users.adminUpdate.updateAchievement', () => prisma.achievement.update({
              where: {
                id: existingAchievement.id,
              },
              data: {
                count: achievement.count,
              },
            }));
          } else {
            await traced('users.adminUpdate.createAchievement', () => prisma.achievement.create({
              data: {
                userId: user.id,
                name: achievement.name,
                count: achievement.count,
              },
            }));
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
          achievements: {
            select: {
              name: true,
              count: true,
            },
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

      // Order by rarety then count
      mergedAchievements.sort((a, b) => {
        const aRarety = RaretyOrder.indexOf(AchievementData[a.name].rarety);
        const bRarety = RaretyOrder.indexOf(AchievementData[b.name].rarety);

        if (aRarety < bRarety) {
          return 1;
        }

        if (aRarety > bRarety) {
          return -1;
        }

        if (a.count > b.count) {
          return -1;
        }

        if (a.count < b.count) {
          return 1;
        }

        return 0;
      });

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
      } = req.body;

      if (!userId) {
        throw new MissingElementError(translate('missingParameters'));
      }

      if (!isUuid(userId)) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      if (bruteId && !isUuid(bruteId)) {
        throw new ExpectedError(translate('invalidParameters'));
      }

      if (month && typeof month !== 'number') {
        throw new ExpectedError(translate('invalidParameters'));
      }

      if (year && typeof year !== 'number') {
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

      let granularity: StatsGranularity;

      if (year) {
        if (month) {
          granularity = StatsGranularity.monthly;
        } else {
          granularity = StatsGranularity.yearly;
        }
      } else {
        granularity = StatsGranularity.allTime;
      }

      let start = dayjs.utc();
      let end = dayjs.utc();

      if (year && granularity === StatsGranularity.yearly) {
        start = start.set('year', year).startOf('year');
        end = start.endOf('year');
      }

      if (month && granularity === StatsGranularity.monthly) {
        start = start.set('month', month).startOf('month');
        end = start.endOf('month');
      }

      // Alltime: We fetch the last 365 days of daily + alltime
      // Otherwise, we fetch stats within the specified date range based on the granularity.

      const where = granularity !== StatsGranularity.allTime
        ? {
          date: {
            gte: start.toDate(),
            lte: end.toDate(),
          },
          granularity: { in: [granularity, StatsGranularity.daily] },
        }
        : {
          OR: [
            {
              granularity: StatsGranularity.daily,
              date: { gte: dayjs.utc().subtract(365, 'days').toDate() },
            },
            { granularity: StatsGranularity.allTime },
          ],
        };

      if (bruteId) {
        const stats = await traced('users.getStats.getStats', () => prisma.bruteStats.findMany({
          where: {
            bruteId,
            ...where,
          },
          orderBy: { date: 'desc' },
        }));

        // We don't need daily stats for level up, only the relevant granularity
        const levelupStats = await traced('users.getStats.getLevelUpStats', () => prisma.bruteLevelUpStat.findMany({
          where: {
            bruteId,
            granularity: granularity,
            date: granularity === StatsGranularity.allTime
              ? undefined
              : {
                gte: start.toDate(),
                lte: end.toDate(),
              },
          },
          orderBy: { date: 'desc' },
        }));

        const daily = stats.filter((s) => s.granularity === StatsGranularity.daily);
        const current = stats.find((s) => s.granularity === granularity);

        const parsedLevelUpStats: CalculatedLevelUpStats = {
          pet: {},
          weapon: {},
          skill: {},
          stats: {},
        };

        for (const stat of levelupStats) {
          if (!parsedLevelUpStats[stat.choiceType]) {
            parsedLevelUpStats[stat.choiceType] = {};
          }

          if (!parsedLevelUpStats[stat.choiceType][stat.choice]) {
            parsedLevelUpStats[stat.choiceType][stat.choice] = {
              offered: 0,
              picked: 0,
            };
          }

          const choice = parsedLevelUpStats[stat.choiceType][stat.choice];

          if (choice) {
            choice.offered += stat.offered;
            choice.picked += stat.picked;
          }
        }

        res.send({
          user,
          daily,
          current: current ? {
            ...current,
            levelUp: parsedLevelUpStats,
          } : undefined,
        });

        return;
      }

      const stats = await traced('users.getStats.getStats', () => prisma.userStats.findMany({
        where: {
          userId,
          ...where,
        },
        orderBy: { date: 'desc' },
      }));

      const levelupStats = await traced('users.getStats.getLevelUpStats', () => prisma.userLevelUpStat.findMany({
        where: {
          userId,
          granularity: granularity,
          date: granularity === StatsGranularity.allTime
            ? undefined
            : {
              gte: start.toDate(),
              lte: end.toDate(),
            },
        },
      }));

      const daily = stats.filter((s) => s.granularity === StatsGranularity.daily);
      const current = stats.find((s) => s.granularity === granularity);

      // Parse level up stats into the desired format
      const parsedLevelUpStats: CalculatedLevelUpStats = {
        pet: {},
        weapon: {},
        skill: {},
        stats: {},
      };

      for (const stat of levelupStats) {
        if (!parsedLevelUpStats[stat.choiceType]) {
          parsedLevelUpStats[stat.choiceType] = {};
        }

        if (!parsedLevelUpStats[stat.choiceType][stat.choice]) {
          parsedLevelUpStats[stat.choiceType][stat.choice] = {
            offered: 0,
            picked: 0,
          };
        }

        const choice = parsedLevelUpStats[stat.choiceType][stat.choice];

        if (choice) {
          choice.offered += stat.offered;
          choice.picked += stat.picked;
        }
      }

      res.send({
        user,
        daily,
        current: current ? {
          ...current,
          levelUp: parsedLevelUpStats,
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
      if (!req.params.userId) {
        throw new MissingElementError('No user ID provided');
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

      let dinoRpgDone = false;

      const dinoRpgResponse = await fetch(`${GLOBAL.config.dinoRpgUrl}/api/v1/eternaltwin/${authed.id}`);
      const data = await dinoRpgResponse.text();

      dinoRpgDone = data === 'true';

      if (data !== 'true' && data !== 'false') {
        if (data.includes('doesn\'t exist.')) {
          throw new NotFoundError(translate('noDinoRpgAccount', authed));
        }

        if (data.includes('404 Not Found')) {
          throw new NotFoundError(translate('dinoRpgServerDown', authed));
        }

        throw new ExpectedError(data);
      }

      if (!dinoRpgDone) {
        throw new ExpectedError(translate('needToUseEveryAction', authed));
      }

      // Update brutes who already fought today (+1 fight left)
      await traced('users.getDinoRpgRewards.updateUser', () => prisma.user.update({
        where: { id: authed.id },
        data: {
          dinorpgDone: new Date(),
          brutes: {
            updateMany: {
              where: {
                deletedAt: null,
                lastFight: {
                  gte: new Date(),
                },
              },
              data: {
                fightsLeft: {
                  increment: 1,
                },
              },
            },
          },
        },
      }));

      // Get brutes who didn't fight today
      const brutes = await traced('users.getDinoRpgRewards.getBrutes', () => prisma.brute.findMany({
        where: {
          userId: authed.id,
          deletedAt: null,
          OR: [
            { lastFight: { lt: new Date() } },
            { lastFight: null },
          ],
        },
        select: {
          id: true,
          skills: true,
          lastFight: true,
          fightsLeft: true,
          eventId: true,
        },
      }));

      const modifiers = await ServerState.getModifiers(prisma);

      for (const brute of brutes) {
        const fightsLeft = getFightsLeft(
          {
            ...brute,
            skills: getTieredSkills(brute, modifiers),
          },
        ) + 1;

        await traced('users.getDinoRpgRewards.updateBrute', () => prisma.brute.update({
          where: {
            id: brute.id,
          },
          data: {
            fightsLeft,
            lastFight: new Date(),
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

      if (req.body.id && !authed.admin) {
        throw new ForbiddenError(translate('unauthorized', authed));
      }

      if (req.body.id && !isUuid(req.body.id)) {
        throw new InvalidAPIUseError(authed, translate('invalidParameters', authed));
      }

      const userId = req.body.id || authed.id;

      const user = await traced('users.deleteAccount.getUser', () => prisma.user.findFirst({
        where: { id: userId },
        select: {
          id: true,
          createdAt: true,
          brutes: {
            where: {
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
          },
        },
      }));

      if (!user) {
        throw new NotFoundError(translate('userNotFound', authed));
      }

      // Prevent deleting the day of creation
      if (dayjs.utc().isSame(dayjs.utc(user.createdAt), 'day')) {
        throw new ForbiddenError(translate('cannotDeleteSameDay', authed));
      }

      await deleteBrutes(prisma, user.brutes);

      // Delete account (soft delete)
      await traced('users.deleteAccount.revokeAccess', () => prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            bannedAt: new Date(),
            banReason: 'account_deleted',
          },
        });

        await revokeAccountSession(tx, user.id);
      }));

      createUserLog(prisma, {
        type: UserLogType.DELETED,
        userId: user.id,
      });

      if (user.id === authed.id) {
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

      const brute = await traced('users.transferBrute.getBrute', () => prisma.brute.findFirst({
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

      const user = await traced('users.transferBrute.getUser', () => prisma.user.findFirst({
        where: { id: authed.id },
        select: {
          transferedBrutesCount: true,
          fingerprints: true,
          createdAt: true,
        },
      }));

      if (!user) {
        throw new NotFoundError(translate('userNotFound', authed));
      }

      if (user.transferedBrutesCount >= 1) {
        throw new LimitError(translate('transferLimitReached', authed));
      }

      const targetUser = await traced('users.transferBrute.getTargetUser', () => prisma.user.findFirst({
        where: {
          id: targetUserId,
          bannedAt: null,
        },
        select: {
          id: true,
          name: true,
          bruteLimit: true,
          fingerprints: true,
          brutes: {
            where: {
              deletedAt: null,
            },
            select: {
              id: true,
            },
          },
        },
      }));

      if (!targetUser) {
        throw new NotFoundError(translate('userNotFound', authed));
      }

      if (!targetUser.fingerprints.some((fp) => user.fingerprints.includes(fp))) {
        throw new ForbiddenError(translate('targetUserWithoutSharedFingerprint', authed));
      }

      if (targetUser.brutes.length >= targetUser.bruteLimit) {
        throw new LimitError(translate('targetUserBruteLimitReached', authed));
      }

      // Check if the user was created after the transfer method was implemented (2026-04-20)
      if (dayjs.utc(user.createdAt).isAfter(dayjs.utc('2026-04-20'))) {
        throw new ForbiddenError(translate('userCreatedAfterTransferImplementation', authed));
      }

      // Transfer brute
      await traced('users.transferBrute.updateBrute', () => prisma.brute.update({
        where: { id: brute.id },
        data: {
          userId: targetUser.id,
          favorite: false,
        },
      }));

      // Transfer achievements related to the brute
      await traced('users.transferBrute.updateAchievements', () => prisma.achievement.updateMany({
        where: {
          userId: authed.id,
          bruteId: brute.id,
        },
        data: {
          userId: targetUser.id,
        },
      }));

      // Transfer inventory items related to the brute
      await traced('users.transferBrute.updateInventoryItems', () => prisma.inventoryItem.updateMany({
        where: {
          userId: authed.id,
          bruteId: brute.id,
        },
        data: {
          userId: targetUser.id,
        },
      }));

      // Increment transfer count
      await traced('users.transferBrute.incrementTransferCount', () => prisma.user.update({
        where: { id: authed.id },
        data: {
          transferedBrutesCount: {
            increment: 1,
          },
        },
      }));

      createUserLog(prisma, {
        type: UserLogType.TRANSFER_BRUTE,
        userId: authed.id,
        bruteId: brute.id,
        targetUserId: targetUser.id,
      });

      createUserLog(prisma, {
        type: UserLogType.RECEIVE_BRUTE,
        userId: targetUser.id,
        bruteId: brute.id,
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

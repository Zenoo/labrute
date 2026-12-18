import {
  InvalidAPIUseError, LogGetForUserFeedResponse, LogListResponse, NotFoundError,
} from '@labrute/core';
import { LogType, PrismaClient } from '@labrute/prisma';
import type { Request, Response } from 'express';
import { auth } from '../utils/auth.js';
import { sendError } from '../utils/sendError.js';
import { pageOffset } from '../utils/requestValidation.js';
import { translate } from '../utils/translate.js';
import { traced } from '../utils/trace.js';

export const Logs = {
  list: (prisma: PrismaClient) => async (
    req: Request,
    res: Response<LogListResponse>,
  ) => {
    try {
      if (!req.params.name) {
        res.send([]);

        return;
      }

      // Get brute id
      const brute = await traced('logs.list.findBrute', () => prisma.brute.findFirst({
        where: {
          nameLower: req.params.name?.toLowerCase(),
          deletedAt: null,
        },
        select: { id: true },
      }));

      if (!brute) {
        throw new NotFoundError('Brute not found');
      }

      const now = new Date();

      // Get logs
      const logs = await traced('logs.list.findLogs', () => prisma.log.findMany({
        where: {
          currentBruteId: brute.id,
          date: {
            lte: now,
          },
        },
        orderBy: { date: 'desc' },
        take: 7,
        include: {
          currentBrute: {
            select: { name: true },
          },
        },
      }));

      res.status(200).send(logs);
    } catch (error) {
      sendError(res, error);
    }
  },
  getForUserFeed: (prisma: PrismaClient) => async (
    req: Request<{ page: string }>,
    res: Response<LogGetForUserFeedResponse>,
  ) => {
    try {
      const user = await auth(prisma, req);

      const offset = pageOffset(req.params.page, 20, 0);

      if (offset === undefined) {
        throw new InvalidAPIUseError(user, translate('invalidParameters', user));
      }

      // Get followed brutes
      const brutes = await traced('logs.getForUserFeed.findFollowedBrutes', () => prisma.brute.findMany({
        where: {
          followers: {
            some: {
              id: user.id,
            },
          },
        },
        select: {
          id: true,
          name: true,
          gender: true,
          body: true,
          colors: true,
        },
      }));

      const now = new Date();

      // Get logs
      const logs = await traced('logs.getForUserFeed.findLogs', () => prisma.log.findMany({
        where: {
          date: {
            lte: now,
          },
          type: {
            in: [
              LogType.lvl,
              LogType.up,
            ],
          },
          currentBrute: {
            followers: {
              some: {
                id: user.id,
              },
            },
          },
        },
        orderBy: { date: 'desc' },
        take: 20,
        skip: offset,
        include: {
          currentBrute: {
            select: { name: true },
          },
          destinyChoice: true,
        },
      }));

      res.status(200).send({
        brutes,
        logs,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
};

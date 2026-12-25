import {
  ChristmasStatus,
  ExpectedError, getMaxFightsPerDay, getTieredSkills, isUuid,
} from '@labrute/core';
import { InventoryItemType, PrismaClient } from '@labrute/prisma';
import type { Request, Response } from 'express';
import { getChristmasYear } from '../utils/christmas.js';
import { auth } from '../utils/auth.js';
import { lock } from '../utils/lock.js';
import { sendError } from '../utils/sendError.js';
import { ServerState } from '../utils/ServerState.js';
import { translate } from '../utils/translate.js';

export const Christmas = {
  status: (prisma: PrismaClient) => async (req: Request, res: Response<ChristmasStatus>) => {
    try {
      const user = await auth(prisma, req);
      const now = new Date();
      const year = getChristmasYear(now);

      if (!year) {
        throw new ExpectedError(translate('unauthorized', user));
      }

      const userId = user.id;

      const player = await prisma.christmasPlayer.findUnique({
        where: {
          year_userId: {
            year,
            userId,
          },
        },
        select: {
          opened: true,
        },
      });

      res.send({
        opened: player?.opened ?? false,
      });
    } catch (error) {
      sendError(res, error);
    }
  },
  open: (prisma: PrismaClient) => async (req: Request, res: Response) => {
    try {
      const user = await auth(prisma, req);
      const now = new Date();
      const year = getChristmasYear(now);

      if (!year) {
        throw new ExpectedError(translate('unauthorized', user));
      }

      const { bruteId } = req.params;

      if (!bruteId || !isUuid(bruteId)) {
        throw new ExpectedError(translate('invalidParameters', user));
      }

      const userId = user.id;

      await prisma.$transaction(async (tx) => {
        await lock.User(tx, userId);

        // Locks the brutes before rewarding.
        const brutes = await lock.OwnedBrutes(tx, userId, ['skills', 'lastFight', 'fightsLeft', 'eventId']);

        if (!brutes.some((brute) => brute.id === bruteId)) {
          throw new ExpectedError(translate('invalidParameters', user));
        }

        const player = await tx.christmasPlayer.upsert({
          where: {
            year_userId: {
              year,
              userId,
            },
          },
          create: {
            year,
            userId,
          },
          update: {},
        });

        if (player.opened) {
          throw new ExpectedError(translate('alreadyClaimed', user));
        }

        await tx.christmasPlayer.update({
          where: {
            year_userId: {
              year,
              userId,
            },
          },
          data: { opened: true },
        });

        await tx.user.update({
          where: { id: userId },
          data: { gold: { increment: 250 } },
        });

        const type = InventoryItemType.customizationToken;

        await tx.inventoryItem.upsert({
          where: {
            type_bruteId: {
              bruteId,
              type,
            },
          },
          create: {
            bruteId,
            type,
            count: 1,
          },
          update: { count: { increment: 1 } },
        });

        const today = new Date(now);

        today.setUTCHours(0, 0, 0, 0);

        for (const brute of brutes) {
          const allowance = brute.lastFight && brute.lastFight >= today
            ? brute.fightsLeft
            : getMaxFightsPerDay({
              ...brute,
              skills: getTieredSkills(brute, await ServerState.getModifiers(prisma)),
            });

          await tx.brute.update({
            where: { id: brute.id },
            data: {
              lastFight: today,
              fightsLeft: allowance + 5,
            },
            select: { id: true },
          });
        }

        // Rewards notification
        await tx.notification.create({
          data: {
            userId,
            message: translate('christmas.claimed', user),
          },
        });
      });

      res.send({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  },
};

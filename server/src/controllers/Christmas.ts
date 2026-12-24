import {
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

export const christmas = (prisma: PrismaClient) => async (req: Request, res: Response) => {
  try {
    const user = await auth(prisma, req);
    const { bruteId, action } = req.params;
    const now = new Date();
    const year = getChristmasYear(now);
    const invalid = new ExpectedError(translate('invalidParameters', user));

    if (year === null
      || !bruteId || !isUuid(bruteId) || !action || !['status', 'open'].includes(action)) {
      throw invalid;
    }

    const userId = user.id;

    const where = {
      year_userId: {
        year,
        userId,
      },
    };

    const status = async () => {
      const player = await prisma.christmasPlayer.findUnique({ where });

      return {
        opened: player?.opened ?? false,
        hidden: player?.hidden ?? false,
        wins: player?.wins ?? 0,
        peace: player?.peace ?? false,
        pet: player?.pet ?? false,
        miracle: player?.miracle ?? false,
      };
    };

    if (action === 'status') {
      res.send(await status());

      return;
    }

    const modifiers = await ServerState.getModifiers(prisma);

    await prisma.$transaction(async (tx) => {
      await lock.User(tx, userId);

      // Arena persistence locks the brute before updating Christmas progress.
      const brutes = action === 'open'
        ? await lock.OwnedBrutes(tx, userId, ['skills', 'lastFight', 'fightsLeft', 'eventId'])
        : [];

      const player = await tx.christmasPlayer.upsert({
        where,
        create: {
          year,
          userId,
        },
        update: {},
      });

      if (action === 'open') {
        if (player.opened) {
          throw new ExpectedError(translate('alreadyClaimed', user));
        }

        if (!brutes.some((brute) => brute.id === bruteId)) {
          throw invalid;
        }

        await tx.christmasPlayer.update({
          where,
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
              skills: getTieredSkills(brute, modifiers),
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

        return;
      }
    });

    res.send({
      ...await status(),
    });
  } catch (error) {
    sendError(res, error);
  }
};

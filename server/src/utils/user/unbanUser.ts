import {
  BruteDeletionReason, NotFoundError, isUuid, ExpectedError,
} from '@labrute/core';
import {
  InventoryItemType, Prisma, PrismaClient,
} from '@labrute/prisma';
import type { AuthedUser } from '../auth.js';
import { lockAccountSanction } from './accountSanctionLock.js';
import { traced } from '../trace.js';

export const unbanUserInTransaction = async (
  tx: Prisma.TransactionClient,
  rawId: string,
  actor?: AuthedUser,
  auditReason = 'Manual account unban',
) => {
  if (!isUuid(rawId)) {
    throw new ExpectedError('Invalid account ID');
  }

  const id = rawId.toLowerCase();

  await lockAccountSanction(tx, id);

  const user = await traced('unbanUser.getUser', () => tx.user.findUnique({
    where: { id },
    select: {
      bannedAt: true,
      brutes: {
        where: {
          deletedAt: { not: null },
          deletionReason: BruteDeletionReason.BANNED_USER,
        },
        select: {
          id: true,
          name: true,
        },
      },
    },
  }));

  if (!user) {
    throw new NotFoundError('User not found');
  }

  if (!user.bannedAt) {
    return;
  }

  // Restore all brutes
  for (const brute of user.brutes) {
    // Check if the name is available
    const duplicate = await traced('unbanUser.countDuplicateBrute', () => tx.brute.count({
      where: {
        name: brute.name,
        deletedAt: null,
      },
    }));

    if (duplicate) {
      // Rename brute with _unbanned suffix
      await traced('unbanUser.updateBruteName', () => tx.brute.update({
        where: { id: brute.id },
        data: { name: `${brute.name}_unbanned` },
      }));

      // Add 1x free name change
      await traced('unbanUser.upsertInventoryItem', () => tx.inventoryItem.upsert({
        where: {
          type_bruteId: {
            type: InventoryItemType.nameChange,
            bruteId: brute.id,
          },
        },
        create: {
          type: InventoryItemType.nameChange,
          bruteId: brute.id,
          count: 1,
        },
        update: { count: { increment: 1 } },
      }));
    }

    // Restore brute
    await traced('unbanUser.updateBrute', () => tx.brute.update({
      where: { id: brute.id },
      data: {
        deletedAt: null,
        deletionReason: null,
      },
    }));
  }

  await traced('unbanUser.updateUser', () => tx.user.update({
    where: { id },
    data: {
      bannedAt: null,
      banReason: null,
      banAppealCode: null,
    },
  }));

  await traced('unbanUser.createSecurityAction', () => tx.securityAction.create({
    data: {
      subjectType: 'account',
      subjectId: id,
      userId: id,
      actorId: actor?.id ?? null,
      action: 'unban',
      reason: auditReason,
    },
  }));
};

export const unbanUser = (prisma: PrismaClient, rawId: string, actor: AuthedUser) => (
  prisma.$transaction((tx) => unbanUserInTransaction(tx, rawId, actor), { timeout: 30000 })
);

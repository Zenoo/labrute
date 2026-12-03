import type { UserStoreEvent } from '@eternaltwin/core/user/user-store-event';
import { UserStoreEventKind } from '@eternaltwin/core/user/user-store-event-kind';
import { BanReason } from '@labrute/core';
import type { PrismaClient } from '@labrute/prisma';
import urlJoin from 'url-join';
import { lockAccountSanction } from './accountSanctionLock.js';
import { banUserInTransaction } from './banUser.js';
import { unbanUserInTransaction } from './unbanUser.js';

const readEternaltwinUser = async (baseUrl: string, id: string) => {
  const response = await fetch(urlJoin(baseUrl, 'api/v1/users', id), {
    signal: AbortSignal.timeout(2500),
  });

  if (response.status !== 200 && response.status !== 410) {
    throw new Error(`Eternaltwin user lookup returned HTTP ${response.status}`);
  }

  const profile = await response.json() as {
    type?: unknown;
    id?: unknown;
    deleted_at?: unknown;
    display_name?: { current?: { value?: unknown } };
  } | null;

  const disabledAt = typeof profile?.deleted_at === 'string' ? new Date(profile.deleted_at) : null;

  if (profile?.type !== 'User' || profile.id !== id
    || (response.status === 410 && (!disabledAt || Number.isNaN(disabledAt.getTime())))
    || (response.status === 200 && profile.deleted_at !== null)) {
    throw new Error('Invalid Eternaltwin user profile');
  }

  return {
    name: profile.display_name?.current?.value,
    disabledAt,
  };
};

export const syncEternaltwinUser = async (
  prisma: PrismaClient,
  baseUrl: string,
  event: UserStoreEvent,
) => {
  const { id } = event.user;

  await prisma.$transaction(async (tx) => {
    // Serialize the read and write with other deliveries and LaBrute moderation.
    await lockAccountSanction(tx, id);

    const user = await tx.user.findUnique({
      where: { id },
      select: {
        name: true,
        bannedAt: true,
        banReason: true,
      },
    });

    if (!user) {
      return;
    }

    if (event.event === UserStoreEventKind.UserUpdated) {
      // UserUpdated identifies the account but does not include its display name.
      const { name } = await readEternaltwinUser(baseUrl, id);

      if (typeof name !== 'string' || !name) {
        throw new Error('Invalid Eternaltwin display name');
      }

      if (name !== user.name) {
        // Sign-in can also change the display name. Retry if it wrote during the upstream read.
        const updated = await tx.user.updateMany({
          where: {
            id,
            name: user.name,
          },
          data: { name },
        });

        if (!updated.count) {
          throw new Error('Eternaltwin display name changed concurrently');
        }
      }

      return;
    }

    const latest = await tx.securityAction.findFirst({
      where: {
        subjectType: 'eternaltwin',
        subjectId: id,
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
      },
    });

    if (latest && (latest.createdAt > event.time || latest.id === event.id)) {
      return;
    }

    const shouldDisable = event.event === UserStoreEventKind.UserDisabled;

    // Keep the last event even when the account needs no write, including enable before disable.
    // Use a separate subject type so markers do not count as moderation actions.
    const recorded = await tx.securityAction.createMany({
      data: {
        id: event.id,
        subjectType: 'eternaltwin',
        subjectId: id,
        userId: id,
        action: shouldDisable ? 'disabled' : 'enabled',
        reason: 'Eternaltwin account status event',
        createdAt: event.time,
      },
      skipDuplicates: true,
    });

    if (!recorded.count || (user.bannedAt && user.banReason !== BanReason.ETERNALTWIN_DISABLED)) {
      return;
    }

    let disabled = shouldDisable;

    // IDs have random bits within a millisecond, so distinct events at the same time are unordered.
    if (latest?.createdAt.getTime() === event.time.getTime()) {
      const { disabledAt } = await readEternaltwinUser(baseUrl, id);

      disabled = Boolean(disabledAt);
    }

    if (disabled === Boolean(user.bannedAt)) {
      return;
    }

    if (disabled) {
      await banUserInTransaction(
        tx, id, BanReason.ETERNALTWIN_DISABLED, undefined, 'Eternaltwin account disabled',
      );
    } else {
      await unbanUserInTransaction(tx, id, undefined, 'Eternaltwin account re-enabled');
    }
  }, { timeout: 30000 });
};

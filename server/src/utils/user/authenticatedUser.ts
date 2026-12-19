import { type AuthenticatedUser, keys } from '@labrute/core';
import type { Prisma } from '@labrute/prisma';

export const authenticatedUserSelect = {
  id: true,
  name: true,
  lang: true,
  admin: true,
  moderator: true,
  bruteLimit: true,
  gold: true,
  fightSpeed: true,
  backgroundMusic: true,
  dinorpgDone: true,
  displayVersusPage: true,
  alwaysDisplayScrubber: true,
  displayOpponentDetails: true,
  transferedBrutesCount: true,
  termsAccepted: true,
  brutes: {
    where: { deletedAt: null },
    orderBy: [{ favorite: 'desc' }, { createdAt: 'asc' }],
  },
  following: { select: { id: true } },
  notifications: { where: { read: false } },
} satisfies { [Field in keyof AuthenticatedUser]-?: NonNullable<Prisma.UserSelect[Field]> };

const authenticatedUserFields = keys<keyof AuthenticatedUser, unknown>(authenticatedUserSelect);

// OAuth also reads private account state for authentication. Serialize only the response fields.
export const toAuthenticatedUser = (user: AuthenticatedUser): AuthenticatedUser => {
  const entries = authenticatedUserFields.map((field) => [field, user[field]]);

  return Object.fromEntries(entries) as AuthenticatedUser;
};

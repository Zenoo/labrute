import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { ForbiddenError } from '@labrute/core';
import { Prisma, PrismaClient } from '@labrute/prisma';
import type {
  CookieOptions, Request, Response,
} from 'express';
import { traced } from './trace.js';
import { getBrowserId } from './browserId.js';

const sessionCookie = '__Host-labrute-session';
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const recentSignInWindow = 5 * 60 * 1000;

const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  path: '/',
} satisfies CookieOptions;

const hashToken = (token: string) => createHash('sha256').update(token).digest();
const requestHashes = new WeakMap<Pick<Request, 'cookies'>, Buffer>();

const emptySession = Prisma.sql`
  "sessionTokenHash" = NULL, "sessionBrowserId" = NULL, "sessionExpiresAt" = NULL
`;

export const hasSessionCookie = (req: Pick<Request, 'cookies'>) => (
  typeof req.cookies?.[sessionCookie] === 'string'
);

export const getSessionHash = (req: Pick<Request, 'cookies'>) => {
  const cached = requestHashes.get(req);

  if (cached) {
    return cached;
  }

  const token: unknown = req.cookies?.[sessionCookie];

  if (typeof token !== 'string' || token.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return undefined;
  }

  const hash = hashToken(token);

  requestHashes.set(req, hash);

  return hash;
};

export const issueSession = async (
  prisma: PrismaClient,
  req: Pick<Request, 'cookies'>,
  res: Response,
  userId: string,
  browserId: string,
) => {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + sessionLifetime);
  const previousHash = getSessionHash(req) ?? null;

  // Lock both accounts in ID order so concurrent account switches can rotate
  // the previous session without deadlocking each other.
  await traced('session.issue', () => prisma.$transaction(async (tx) => {
    const accounts = await tx.$queryRaw<{ id: string; bannedAt: Date | null }[]>`
      SELECT id, "bannedAt" FROM "User"
      WHERE id = ${userId}::uuid OR "sessionTokenHash" = ${previousHash}::bytea
      ORDER BY id FOR UPDATE
    `;

    const account = accounts.find(({ id }) => id === userId.toLowerCase());

    if (!account || account.bannedAt) {
      throw new ForbiddenError('Account unavailable');
    }

    await tx.$executeRaw`
      UPDATE "User"
      SET "sessionTokenHash" = ${tokenHash}, "sessionBrowserId" = ${browserId}::uuid,
        "sessionExpiresAt" = ${expiresAt}
      WHERE id = ${userId}::uuid
    `;

    if (accounts.length > 1) {
      await tx.$executeRaw`
        UPDATE "User" SET ${emptySession} WHERE "sessionTokenHash" = ${previousHash}::bytea
      `;
    }
  }));

  res.cookie(sessionCookie, token, {
    ...cookieOptions,
    expires: expiresAt,
  });
};

export const clearSessionCookie = (res: Response) => {
  res.clearCookie(sessionCookie, cookieOptions);
};

// Call while holding the account row. Only a completed OAuth exchange can
// set the fixed session lifetime. Session restoration never extends it.
export const hasRecentSession = async (
  tx: Prisma.TransactionClient,
  req: Pick<Request, 'cookies' | 'signedCookies'>,
  userId: string,
) => {
  const hash = getSessionHash(req);
  const browserId = getBrowserId(req);

  if (!hash || !browserId) {
    return false;
  }

  const minExpiresAt = new Date(Date.now() + sessionLifetime - recentSignInWindow);

  const [session] = await traced('session.checkRecent', () => tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "User"
    WHERE id = ${userId}::uuid
      AND "sessionTokenHash" = ${hash}
      AND "sessionBrowserId" = ${browserId}::uuid
      AND "sessionExpiresAt" > ${minExpiresAt}
  `);

  return Boolean(session);
};

export const revokeSession = async (
  prisma: PrismaClient,
  req: Pick<Request, 'cookies'>,
  res: Response,
) => {
  const tokenHash = getSessionHash(req);
  let userId: string | undefined;

  if (tokenHash) {
    const [session] = await traced('session.revoke', () => prisma.$queryRaw<{ id: string }[]>`
      UPDATE "User" SET ${emptySession} WHERE "sessionTokenHash" = ${tokenHash} RETURNING id
    `);

    userId = session?.id;
  }

  clearSessionCookie(res);

  return userId;
};

export const revokeAccountSession = (prisma: Prisma.TransactionClient, userId: string) => (
  traced('session.revokeAccount', () => prisma.$executeRaw`
    UPDATE "User" SET ${emptySession} WHERE id = ${userId}::uuid
  `)
);

// TODO: Remove this function after a few months of deployment, once the legacy cookies are no longer in use.
export const clearLegacySessionCookies = (req: Request, res: Response, hostname: string) => {
  // The retired client cookies used the last two hostname labels as their domain.
  const domain = hostname.split('.').slice(-2).join('.');

  for (const name of ['x-brute-token', 'x-brute-user']) {
    if (typeof req.cookies?.[name] !== 'string') {
      continue;
    }

    res.clearCookie(name, { path: '/' });

    if (domain.includes('.') && !isIP(hostname)) {
      res.clearCookie(name, {
        domain,
        path: '/',
      });
    }
  }
};

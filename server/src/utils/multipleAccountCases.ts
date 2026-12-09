import {
  BanReason, ExpectedError, isUuid, LimitError, NotFoundError,
} from '@labrute/core';
import type {
  MultipleAccountCaseDetailResponse, MultipleAccountCaseExemption, ReviewMultipleAccountCaseRequest,
  UserMultipleAccountsListResponse, MultipleAccountScore,
  CreateMultipleAccountCaseRequest, MultipleAccountCaseReviewEntry,
} from '@labrute/core';
import {
  MultipleAccountCaseDecision, MultipleAccountCaseReview, Prisma, PrismaClient,
} from '@labrute/prisma';
import { createHash, randomUUID } from 'node:crypto';
import type { MultipleAccountObservationGroup } from './accountObservations.js';
import {
  MULTIPLE_ACCOUNT_SCORE_VERSION, scoreMultipleAccountGroup,
} from './multipleAccountScore.js';
import { traced } from './trace.js';
import { adminGridQuery } from './adminGridQuery.js';
import type { AuthedUser } from './auth.js';
import { banUserInTransaction } from './user/banUser.js';

const RULE_VERSION = 1;
const PAGE_SIZE = 25;

const validId = (id: unknown): id is string => typeof id === 'string'
  && id.length === 64 && /^[a-f0-9]{64}$/.test(id);

const validStatus = (status: unknown) => typeof status === 'string'
  && ['open', 'dismissed', 'needs-action'].includes(status);

// Prisma maps the stored needs-action label to an enum member with a valid identifier.
const serializeReview = (review: MultipleAccountCaseReview): MultipleAccountCaseReviewEntry => ({
  ...review,
  decision: review.decision === MultipleAccountCaseDecision.needsAction ? 'needs-action' : review.decision,
});

const summary = {
  id: true,
  appealCode: true,
  ruleVersion: true,
  signal: true,
  browserId: true,
  fingerprint: true,
  ip: true,
  accountCount: true,
  threshold: true,
  confidence: true,
  scoreEvidence: true,
  firstSeen: true,
  lastSeen: true,
  windowStart: true,
  windowEnd: true,
  detectedAt: true,
  excludedCount: true,
  status: true,
  revision: true,
  automaticAt: true,
  automaticNote: true,
} satisfies Prisma.MultipleAccountCaseSelect;

/** Snapshot changed evidence only; retries cannot overwrite evidence or reviewer decisions. */
export const createMultipleAccountCases = async (
  prisma: Pick<PrismaClient, '$queryRaw' | 'multipleAccountCase'>,
  groups: MultipleAccountObservationGroup[],
  now = new Date(),
) => {
  const windowStart = new Date(now.getTime() - 7 * 86400000);
  let created = 0;

  for (let offset = 0; offset < groups.length; offset += 100) {
    const batch = groups.slice(offset, offset + 100).map((group) => ({
      ...group,
      id: createHash('sha256').update(JSON.stringify([
        RULE_VERSION, group.signal, group.browserId, group.fingerprint, group.ip,
        group.userIds, group.firstSeen, group.lastSeen,
        ...(group.metrics ? [MULTIPLE_ACCOUNT_SCORE_VERSION, group.metrics] : []),
      ])).digest('hex'),
    }));

    const exclusions = await traced('multipleAccountCases.exclusions', () => prisma.$queryRaw<{
      id: string; count: number; exemptions: MultipleAccountCaseExemption[];
    }[]>`
      WITH candidates AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(batch.map((row) => ({
    id: row.id,
    browserId: row.browserId,
    fingerprint: row.fingerprint,
    ip: row.ip,
  })))}::jsonb) AS c(id text, "browserId" text, fingerprint text, ip text)
      ), excluded AS (
        SELECT DISTINCT c.id, e."userId"::text, e."browserId", e.reason, e."createdAt"
        FROM candidates c
        JOIN "AccountObservation" o ON
          (c."browserId" IS NOT NULL AND o."browserId" = c."browserId"::uuid)
          OR (c."browserId" IS NULL AND o.fingerprint = c.fingerprint AND o.ip = c.ip)
        JOIN "SharedBrowserExemption" e ON e."userId" = o."userId"
          AND e."browserId" = o."browserId"::text
        JOIN "User" u ON u.id = o."userId" AND u."bannedAt" IS NULL
        WHERE o."formatVersion" = 2
          AND o."lastSeen" >= (${windowStart}::timestamptz AT TIME ZONE 'UTC')
          AND o."lastSeen" <= (${now}::timestamptz AT TIME ZONE 'UTC')
      ), numbered AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY "userId", "browserId") AS n
        FROM excluded
      )
      SELECT id, COUNT(*)::int AS count,
        jsonb_agg(jsonb_build_object('userId', "userId", 'browserId', "browserId",
          'reason', reason, 'createdAt', "createdAt") ORDER BY n) FILTER (WHERE n <= 100) AS exemptions
      FROM numbered GROUP BY id
    `);

    const byId = new Map(exclusions.map((row) => [row.id, row]));

    const result = await traced('multipleAccountCases.create', () => prisma.multipleAccountCase.createMany({
      data: batch.map((row) => ({
        id: row.id,
        ruleVersion: RULE_VERSION,
        signal: row.signal,
        browserId: row.browserId,
        fingerprint: row.fingerprint,
        ip: row.ip,
        userIds: row.userIds,
        accountCount: row.userIds.length,
        threshold: row.signal === 'browser' ? 3 : 30,
        confidence: 'uncalibrated',
        scoreEvidence: row.metrics
          ? scoreMultipleAccountGroup(
            row.signal, row.userIds.length, row.metrics,
          )
          : Prisma.DbNull,
        firstSeen: row.firstSeen,
        lastSeen: row.lastSeen,
        windowStart,
        windowEnd: now,
        detectedAt: now,
        exemptions: (byId.get(row.id)?.exemptions ?? []),
        excludedCount: byId.get(row.id)?.count ?? 0,
      })),
      skipDuplicates: true,
    }));

    created += result.count;
  }

  return created;
};

export const createManualMultipleAccountCase = async (
  prisma: PrismaClient, actor: AuthedUser, input: CreateMultipleAccountCaseRequest,
) => {
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';

  if (!Array.isArray(input?.userIds) || input.userIds.length < 2 || input.userIds.length > 25
    || !input.userIds.every((id) => typeof id === 'string' && isUuid(id))
    || !reason || reason.length > 500 || reason.includes('\0')) {
    throw new ExpectedError('Enter 2-25 account IDs and an explanation (1-500 characters).');
  }

  // Use a consistent account lock order for overlapping batches.
  const userIds = [...new Set(input.userIds.map((id) => id.toLowerCase()))].sort();

  if (userIds.length !== input.userIds.length) {
    throw new ExpectedError('Each account ID must be listed once.');
  }

  return prisma.$transaction(async (tx) => {
    const now = new Date();

    const { id, appealCode } = await tx.multipleAccountCase.create({
      data: {
        id: createHash('sha256').update(randomUUID()).digest('hex'),
        signal: 'manual',
        ruleVersion: 0,
        userIds,
        accountCount: userIds.length,
        threshold: 0,
        confidence: 'manual',
        firstSeen: now,
        lastSeen: now,
        windowStart: now,
        windowEnd: now,
        detectedAt: now,
        exemptions: [],
        excludedCount: 0,
        status: 'processed',
        reviews: {
          create: {
            revision: 1,
            reviewerId: actor.id,
            decision: MultipleAccountCaseDecision.created,
            reason,
          },
        },
      },
      select: {
        id: true,
        appealCode: true,
      },
    });

    for (const userId of userIds) {
      const changed = await banUserInTransaction(
        tx, userId, BanReason.MULTIPLE_ACCOUNTS, actor, reason, appealCode,
      );

      if (!changed) {
        throw new ExpectedError(`Account ${userId} is already banned. No case was created.`);
      }
    }

    return { id };
  }, { timeout: 30000 });
};

export const listMultipleAccountCases = async (
  prisma: PrismaClient, status: unknown = 'open', cursor?: unknown, userId?: unknown, rawGrid?: unknown,
): Promise<UserMultipleAccountsListResponse> => {
  if ((!validStatus(status) && status !== 'processed' && status !== 'all')
    || (cursor !== undefined && !validId(cursor))
    || (userId !== undefined && (typeof userId !== 'string' || !isUuid(userId)))) {
    throw new ExpectedError('Invalid case filter or cursor');
  }

  const grid = adminGridQuery(rawGrid, {
    signal: 'text',
    accountCount: 'number',
    detectedAt: 'date',
  });

  const rows = await traced('multipleAccountCases.list', () => prisma.multipleAccountCase.findMany({
    where: {
      ...(status !== 'all' ? { status: String(status) } : {}),
      ...(typeof userId === 'string' ? { userIds: { has: userId.toLowerCase() } } : {}),
      ...grid.where,
    },
    select: summary,
    orderBy: grid.orderBy ?? [{ detectedAt: 'desc' }, { id: 'desc' }],
    take: PAGE_SIZE + 1,
    ...(typeof cursor === 'string' ? {
      cursor: { id: cursor },
      skip: 1,
    } : {}),
  }));

  const page = rows.slice(0, PAGE_SIZE);

  const actions = typeof userId === 'string' && page.length
    ? await traced('multipleAccountCases.listActions', () => prisma.multipleAccountCaseAction.findMany({
      where: {
        userId: userId.toLowerCase(),
        caseId: { in: page.map((row) => row.id) },
      },
    })) : [];

  const byCase = new Map(actions.map((action) => [action.caseId, action]));

  return {
    cases: page.map((row) => ({
      ...row,
      scoreEvidence: row.scoreEvidence as MultipleAccountScore | null,
      accountAction: byCase.get(row.id),
    })),
    nextCursor: rows.length > PAGE_SIZE
      ? rows[PAGE_SIZE - 1]?.id ?? null
      : null,
  };
};

export const getMultipleAccountCase = async (
  prisma: PrismaClient, id: unknown, offset: unknown = '0', accountId?: unknown,
): Promise<MultipleAccountCaseDetailResponse> => {
  const code = typeof id === 'string' ? id.trim().replace(/^MC-/i, '').toLowerCase() : '';

  if ((!validId(id) && !isUuid(code)) || typeof offset !== 'string' || !/^\d{1,8}$/.test(offset)
    || (accountId !== undefined && (typeof accountId !== 'string' || !isUuid(accountId)))) {
    throw new ExpectedError('Invalid case ID or account offset');
  }

  const index = Number(offset);

  const row = await traced('multipleAccountCases.get', () => prisma.multipleAccountCase.findUnique({
    where: validId(id) ? { id } : { appealCode: code },
    select: {
      ...summary,
      exemptions: true,
    },
  }));

  if (!row) {
    throw new NotFoundError('Case not found');
  }

  const caseId = row.id;
  let appealingAccount: MultipleAccountCaseDetailResponse['appealingAccount'];

  if (typeof accountId === 'string') {
    // Validate snapshot membership independently of pagination; never guess from the visible page.
    const [account] = await traced('multipleAccountCases.appealingAccount', () => prisma.$queryRaw<
      NonNullable<MultipleAccountCaseDetailResponse['appealingAccount']>[]
    >`
      SELECT ${accountId.toLowerCase()}::text AS id, u.name, u."bannedAt", u."banReason",
        u."banAppealCode", u."appealReference", (u.id IS NULL) AS deleted
      FROM "MultipleAccountCase" c
      LEFT JOIN "User" u ON u.id = ${accountId.toLowerCase()}::uuid
      WHERE c.id = ${caseId} AND ${accountId.toLowerCase()}::uuid = ANY(c."userIds")
    `);

    if (!account) {
      throw new ExpectedError('The appealing account is not a member of this case');
    }

    appealingAccount = account;
  }

  // Keep the original explanation visible even after the bounded review history fills up.
  const manual = row.signal === 'manual';

  const [members, reviews, creationReview] = await Promise.all([
    traced('multipleAccountCases.members', () => prisma.$queryRaw<{ id: string }[]>`
      SELECT member.id::text AS id FROM "MultipleAccountCase" c
      CROSS JOIN LATERAL unnest(c."userIds"[${index + 1}::int : ${index + PAGE_SIZE + 1}::int])
        WITH ORDINALITY AS member(id, position)
      WHERE c.id = ${caseId} ORDER BY member.position
    `),
    traced('multipleAccountCases.reviews', () => prisma.multipleAccountCaseReview.findMany({
      where: {
        caseId,
        ...(manual ? { revision: { gt: 1 } } : {}),
      },
      orderBy: { revision: 'desc' },
      take: 25,
    })),
    manual ? prisma.multipleAccountCaseReview.findUnique({
      where: {
        caseId_revision: {
          caseId,
          revision: 1,
        },
      },
    }) : null,
  ]);

  const selected = members.slice(0, PAGE_SIZE);

  const [accounts, actions] = await Promise.all([
    traced('multipleAccountCases.accounts', () => prisma.user.findMany({
      where: { id: { in: selected.map((user) => user.id) } },
      select: {
        id: true,
        name: true,
        bannedAt: true,
        banReason: true,
        createdAt: true,
        lastSeen: true,
      },
    })),
    traced('multipleAccountCases.actions', () => prisma.multipleAccountCaseAction.findMany({
      where: {
        caseId,
        userId: { in: selected.map((user) => user.id) },
      },
    })),
  ]);

  const byId = new Map(accounts.map((user) => [user.id, user]));
  const byUser = new Map(actions.map((action) => [action.userId, action]));

  const { exemptions, ...caseSummary } = row;

  return {
    ...(appealingAccount ? { appealingAccount } : {}),
    ...(creationReview ? { creationReview: serializeReview(creationReview) } : {}),
    case: {
      ...caseSummary,
      scoreEvidence: caseSummary.scoreEvidence as MultipleAccountScore | null,
    },
    users: selected.map((user) => ({
      ...(byId.get(user.id) ?? {
        id: user.id,
        name: null,
        bannedAt: null,
        banReason: null,
        createdAt: null,
        lastSeen: null,
      }),
      automaticAction: byUser.get(user.id),
    })),
    nextAccountOffset: members.length > PAGE_SIZE ? index + PAGE_SIZE : null,
    exemptions: exemptions as unknown as MultipleAccountCaseExemption[],
    reviews: reviews.map(serializeReview),
  };
};

export const reviewMultipleAccountCase = async (
  prisma: PrismaClient, id: unknown, actorId: string, input: ReviewMultipleAccountCaseRequest,
) => {
  const reason = typeof input?.reason === 'string' ? input.reason.trim() : '';

  if (!validId(id) || !isUuid(actorId) || !Number.isSafeInteger(input?.revision)
    || input.revision < 1 || input.revision > 2147483646
    || !validStatus(input?.decision) || !reason || reason.length > 500) {
    throw new ExpectedError('Case, revision, decision and reason (1-500 characters) are required');
  }

  const decision = input.decision === 'needs-action'
    ? MultipleAccountCaseDecision.needsAction : input.decision;

  return prisma.$transaction(async (tx) => {
    const updated = await traced('multipleAccountCases.review.update', () => tx.multipleAccountCase.updateMany({
      where: {
        id,
        revision: input.revision,
      },
      data: {
        status: input.decision,
        revision: { increment: 1 },
      },
    }));

    if (!updated.count) {
      const current = await traced('multipleAccountCases.review.current', () => tx.multipleAccountCase.findUnique({
        where: { id },
        select: { revision: true },
      }));

      if (!current) {
        throw new NotFoundError('Case not found');
      }

      const retry = current.revision === input.revision + 1
        ? await traced('multipleAccountCases.review.retry', () => tx.multipleAccountCaseReview.findFirst({
          where: {
            caseId: id,
            revision: current.revision,
            reviewerId: actorId,
            decision,
            reason,
          },
        })) : null;

      if (retry) {
        return { revision: current.revision };
      }

      throw new LimitError('Case changed. Reload before reviewing.');
    }

    await traced('multipleAccountCases.review.create', () => tx.multipleAccountCaseReview.create({
      data: {
        id: randomUUID(),
        caseId: id,
        revision: input.revision + 1,
        reviewerId: actorId,
        decision,
        reason,
      },
    }));

    await traced('multipleAccountCases.review.stopActions', () => tx.multipleAccountCaseAction.updateMany({
      where: {
        caseId: id,
        status: { in: ['pending', 'failed'] },
      },
      data: {
        status: 'skipped',
        reason: 'Stopped by manual case review',
        updatedAt: new Date(),
      },
    }));

    return { revision: input.revision + 1 };
  });
};

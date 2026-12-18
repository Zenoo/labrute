import {
  CalculatedBrute, canLevelUp, getMaxFightsPerDay, getXPNeeded, LimitError, NotFoundError,
} from '@labrute/core';
import type {
  Brute, Prisma, User,
} from '@labrute/prisma';
import dayjs from 'dayjs';
import { traced } from '../trace.js';
import { translate } from '../translate.js';

type ClaimFightCreditOptions = {
  brute: Pick<Brute, 'id' | 'eventId' | 'lastFight' | 'fightsLeft' | 'level' | 'xp' | 'skills'>;
  skills: CalculatedBrute['skills'];
  user: Pick<User, 'id' | 'lang'>;
} & ({ kind: 'arena' } | { kind: 'clanBoss'; clanId: string });

export const claimFightCredit = async (
  prisma: Pick<Prisma.TransactionClient, 'brute'>,
  options: ClaimFightCreditOptions,
  now = new Date(),
) => {
  const {
    brute, skills, user,
  } = options;

  const today = dayjs.utc(now).startOf('day').toDate();
  const tomorrow = dayjs.utc(today).add(1, 'day').toDate();

  const todayRange = {
    gte: today,
    lt: tomorrow,
  };

  const foughtToday = brute.lastFight && brute.lastFight >= today && brute.lastFight < tomorrow;
  const arena = options.kind === 'arena';

  if (foughtToday && brute.fightsLeft <= 0) {
    throw new LimitError(translate('noFightsLeft', user));
  }

  if (arena && canLevelUp(brute)) {
    throw new LimitError(translate('cantFightBeforeLevelingUp', user));
  }

  const scope = {
    id: brute.id,
    userId: user.id,
    deletedAt: null,
    clanId: options.kind === 'clanBoss' ? options.clanId : undefined,
  };

  const eligibility = {
    ...scope,
    eventId: brute.eventId,
    level: brute.level,
    xp: arena ? { lt: getXPNeeded(brute.level + 1) } : undefined,
  };

  if (!foughtToday) {
    // Only the first successful claim for the UTC day can initialize its allowance.
    const [reset] = await traced('fightCredit.resetAndClaim', () => prisma.brute.updateManyAndReturn({
      where: {
        ...eligibility,
        OR: [{ lastFight: null }, { lastFight: { lt: today } }],
        skills: { equals: brute.skills },
      },
      data: {
        lastFight: today,
        fightsLeft: getMaxFightsPerDay({
          ...brute,
          skills,
        }) - 1,
      },
      select: { fightsLeft: true },
    }));

    if (reset) {
      return reset.fightsLeft;
    }
  }

  // A concurrent rollover may have initialized the day. Spend from the current balance.
  const [claim] = await traced('fightCredit.claim', () => prisma.brute.updateManyAndReturn({
    where: {
      ...eligibility,
      lastFight: todayRange,
      fightsLeft: { gt: 0 },
    },
    data: { fightsLeft: { decrement: 1 } },
    select: { fightsLeft: true },
  }));

  if (claim) {
    return claim.fightsLeft;
  }

  const current = await traced('fightCredit.rejectedClaim', () => prisma.brute.findFirst({
    where: scope,
    select: {
      lastFight: true,
      fightsLeft: true,
      level: true,
      xp: true,
    },
  }));

  if (!current) {
    throw new NotFoundError(translate('bruteNotFound', user));
  }

  const { lastFight } = current;

  if (lastFight && lastFight >= today && lastFight < tomorrow && current.fightsLeft <= 0) {
    throw new LimitError(translate('noFightsLeft', user));
  }

  if (arena && canLevelUp(current)) {
    throw new LimitError(translate('cantFightBeforeLevelingUp', user));
  }

  throw new LimitError(translate('slowDown', user));
};

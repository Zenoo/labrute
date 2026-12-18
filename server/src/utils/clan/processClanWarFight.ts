import {
  ClanWarMaxParticipants, getCalculatedBrute, isWinner, Modifiers,
} from '@labrute/core';
import {
  Brute, ClanWarStatus, Prisma, PrismaClient,
} from '@labrute/prisma';
import { LOGGER } from '../../context.js';
import { generateFightWithRetry } from '../fight/generateFight.js';
import { updateAchievements } from '../fight/updateAchievements.js';
import { lock } from '../lock.js';
import { selectLockedRows } from '../selectLockedRows.js';
import { shuffle } from '../shuffle.js';
import { increaseStats } from '../stats/updateStats.js';
import { eligibleWarFighters } from './eligibleWarFighters.js';

type Side = 'attacker' | 'defender';

const getRound = async (tx: Prisma.TransactionClient, warId: string, today: Date) => {
  await lock.ClanWar(tx, warId);

  const war = await tx.clanWar.findFirst({
    where: {
      id: warId,
      status: ClanWarStatus.ongoing,
      date: { lt: today },
      fights: { none: { date: today } },
    },
    select: {
      id: true,
      duration: true,
      attackerId: true,
      defenderId: true,
      attackerWins: true,
      defenderWins: true,
      _count: { select: { fights: true } },
    },
  });

  if (!war || war._count.fights >= war.duration) {
    return null;
  }

  return {
    ...war,
    day: war._count.fights + 1,
  };
};

type Round = NonNullable<Awaited<ReturnType<typeof getRound>>>;

const getPlannedFighters = (tx: Prisma.TransactionClient, round: Round, side: Side) => {
  const clanId = side === 'attacker' ? round.attackerId : round.defenderId;

  if (!clanId) {
    return [];
  }

  const relation = side === 'attacker' ? 'inClanWarAttackerFighters' : 'inClanWarDefenderFighters';

  return tx.brute.findMany({
    where: {
      AND: [
        eligibleWarFighters(clanId, round.id, round.day),
        {
          [relation]: {
            some: {
              clanWarId: round.id,
              day: round.day,
            },
          },
        },
      ],
    },
    orderBy: { id: 'asc' },
    take: ClanWarMaxParticipants,
  });
};

const getLineup = async (tx: Prisma.TransactionClient, round: Round, side: Side) => {
  const planned = await getPlannedFighters(tx, round, side);
  const clanId = side === 'attacker' ? round.attackerId : round.defenderId;

  if (planned.length || !clanId) {
    return {
      planned,
      fighters: planned,
    };
  }

  const candidates = await tx.brute.findMany({
    where: eligibleWarFighters(clanId, round.id, round.day),
    select: { id: true },
  });

  const ids = shuffle(candidates).slice(0, ClanWarMaxParticipants).map(({ id }) => id);
  const fighters = await tx.brute.findMany({ where: { id: { in: ids } } });

  return {
    planned,
    fighters,
  };
};

type Lineup = Awaited<ReturnType<typeof getLineup>>;

const lineupStillEligible = async (
  tx: Prisma.TransactionClient,
  round: Round,
  side: Side,
  lineup: Lineup,
) => {
  const current = await getPlannedFighters(tx, round, side);

  if (current.length !== lineup.planned.length
    || current.some(({ id }, index) => id !== lineup.planned[index]?.id)) {
    return false;
  }

  if (current.length) {
    return true;
  }

  const clanId = side === 'attacker' ? round.attackerId : round.defenderId;

  if (!clanId) {
    return false;
  }

  const count = await tx.brute.count({
    where: {
      ...eligibleWarFighters(clanId, round.id, round.day),
      id: { in: lineup.fighters.map(({ id }) => id) },
    },
  });

  return count === lineup.fighters.length;
};

const rosterMembers = (brutes: Brute[]) => brutes.map(({ id }) => ({ id }));

export const processClanWarFight = async (
  prisma: PrismaClient,
  warId: string,
  today: Date,
  modifiers: Modifiers,
) => {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await prisma.$transaction(async (tx) => {
      const round = await getRound(tx, warId, today);

      if (!round) {
        return null;
      }

      const attackers = await getLineup(tx, round, 'attacker');
      const defenders = await getLineup(tx, round, 'defender');

      if (!attackers.fighters.length || !defenders.fighters.length) {
        const winnerId = attackers.fighters.length
          ? round.attackerId
          : round.defenderId ?? round.attackerId;

        await tx.clanWar.update({
          where: { id: warId },
          data: {
            winnerId,
            status: winnerId ? ClanWarStatus.waitingForRewards : ClanWarStatus.finished,
          },
        });

        return null;
      }

      return {
        round,
        attackers,
        defenders,
      };
    });

    if (!snapshot) {
      return false;
    }

    const {
      round, attackers, defenders,
    } = snapshot;

    // Keep simulation outside the lock. A roster edit invalidates this snapshot at commit.
    const { data: fight, deferredAchievements } = await generateFightWithRetry({
      prisma,
      team1: { brutes: attackers.fighters.map((brute) => getCalculatedBrute(brute, modifiers)) },
      team2: { brutes: defenders.fighters.map((brute) => getCalculatedBrute(brute, modifiers)) },
      modifiers,
      backups: false,
      achievements: 'deferred',
      clanWar: true,
    }, `clans ${round.attackerId} and ${round.defenderId}`);

    const participants = [...attackers.fighters, ...defenders.fighters];

    const committed = await prisma.$transaction(async (tx) => {
      const current = await getRound(tx, warId, today);

      if (!current || current.day !== round.day
        || current.attackerId !== round.attackerId || current.defenderId !== round.defenderId) {
        return false;
      }

      await selectLockedRows(tx, 'Brute', [], Prisma.sql`
        id IN (${Prisma.join(participants.map(({ id }) => Prisma.sql`${id}::uuid`))})
      `, { orderById: true });

      if (!await lineupStillEligible(tx, current, 'attacker', attackers)
        || !await lineupStillEligible(tx, current, 'defender', defenders)) {
        return false;
      }

      const attackerMembers = rosterMembers(attackers.fighters);
      const defenderMembers = rosterMembers(defenders.fighters);

      const key = {
        clanWarId: warId,
        day: current.day,
      };

      await tx.clanWarFighters.upsert({
        where: { clanWarId_day: key },
        create: {
          ...key,
          attackers: { connect: attackerMembers },
          defenders: { connect: defenderMembers },
        },
        update: {
          attackers: { set: attackerMembers },
          defenders: { set: defenderMembers },
        },
        select: { id: true },
      });

      await tx.fight.create({
        data: {
          ...fight,
          date: today,
          clanWar: { connect: { id: warId } },
        },
        select: { id: true },
      });

      const attackerWon = attackers.fighters.some((brute) => isWinner(brute, fight));
      const attackerWins = current.attackerWins + (attackerWon ? 1 : 0);
      const defenderWins = current.defenderWins + (attackerWon ? 0 : 1);

      const shouldEnd = Math.max(attackerWins, defenderWins) > current.duration / 2
        || current.day >= current.duration;

      const winnerId = attackerWins > defenderWins ? current.attackerId : current.defenderId;

      await tx.clanWar.update({
        where: { id: warId },
        data: {
          status: shouldEnd ? ClanWarStatus.waitingForRewards : ClanWarStatus.ongoing,
          attackerWins,
          defenderWins,
          winnerId: shouldEnd ? winnerId : null,
        },
      });

      if (deferredAchievements) {
        await updateAchievements(tx, deferredAchievements, false, true);
      }

      return true;
    });

    if (committed) {
      for (const brute of participants) {
        increaseStats({
          prisma,
          user: { id: brute.userId },
          brute,
          stats: ['clanWarFights'],
        });
      }

      return true;
    }
  }

  LOGGER.log(`Clan war ${warId} changed during fight generation. Re-run generation to process its current roster.`);

  return false;
};

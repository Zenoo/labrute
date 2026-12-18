import {
  BOSS_GOLD_REWARD, Boss, bosses, CLAN_SIZE_LIMIT, FightLogTemplateCount, randomBetween,
  weightedRandom,
} from '@labrute/core';
import {
  Clan, InventoryItemType, LogType, Prisma, UserLogType,
} from '@labrute/prisma';
import { traced } from '../trace.js';
import type { GenerateFightResult } from './generateFight.js';

export const persistClanBossResult = async (
  tx: Prisma.TransactionClient,
  clan: Pick<Clan, 'id' | 'limit'>,
  boss: Boss,
  bruteId: string,
  fightId: string,
  fight: GenerateFightResult,
) => {
  const { id: clanId } = clan;
  const result = fight.boss;

  if (!result) {
    throw new Error('Missing clan boss fight result');
  }

  if (!result.defeated) {
    await traced('clanBoss.updateClanDamage', () => tx.clan.update({
      where: { id: clanId },
      data: {
        damageOnBoss: { increment: result.damage },
        bossDamages: {
          upsert: {
            where: {
              bruteId_clanId: {
                bruteId,
                clanId,
              },
            },
            update: { damage: { increment: result.damage } },
            create: {
              damage: result.damage,
              bruteId,
            },
          },
        },
      },
    }));

    await traced('clanBoss.createFightLog', () => tx.log.create({
      data: {
        type: LogType.bossFight,
        currentBruteId: bruteId,
        brute: fight.data.winner,
        template: randomBetween(0, FightLogTemplateCount - 1).toString(),
        fightId,
      },
    }));

    return {
      damage: result.damage,
      gold: 0,
      rewardedUserIds: [],
    };
  }

  const { brutes, bossDamages } = await traced('clanBoss.findRewardRecipients', () => (
    tx.clan.findUniqueOrThrow({
      where: { id: clanId },
      select: {
        brutes: {
          select: {
            id: true,
            userId: true,
          },
        },
        bossDamages: {
          select: {
            brute: {
              select: {
                id: true,
                userId: true,
              },
            },
          },
        },
      },
    })
  ));

  const rewardedBrutes = [...brutes, ...bossDamages.flatMap(({ brute }) => (brute ? [brute] : []))];
  const bruteIds = [...new Set(rewardedBrutes.map(({ id }) => id))];

  const rewardedUserIds = [
    ...new Set(rewardedBrutes.flatMap(({ userId }) => (userId ? [userId] : []))),
  ];

  const gold = Math.floor((boss.reward * BOSS_GOLD_REWARD) / rewardedUserIds.length);

  const existingTickets = await traced('clanBoss.findTickets', () => tx.inventoryItem.findMany({
    where: {
      bruteId: { in: bruteIds },
      type: InventoryItemType.bossTicket,
    },
    select: { bruteId: true },
  }));

  const ticketHolders = new Set(existingTickets.map((ticket) => ticket.bruteId));

  await traced('clanBoss.incrementTickets', () => tx.inventoryItem.updateMany({
    where: {
      bruteId: { in: bruteIds.filter((id) => ticketHolders.has(id)) },
      type: InventoryItemType.bossTicket,
    },
    data: { count: { increment: 1 } },
  }));

  await traced('clanBoss.createTickets', () => tx.inventoryItem.createMany({
    data: bruteIds.filter((id) => !ticketHolders.has(id)).map((id) => ({
      bruteId: id,
      type: InventoryItemType.bossTicket,
      count: 1,
    })),
  }));

  await traced('clanBoss.replaceDefeatedBoss', () => tx.clan.update({
    where: { id: clanId },
    data: {
      boss: weightedRandom(bosses).name,
      damageOnBoss: 0,
      limit: Math.min(CLAN_SIZE_LIMIT, clan.limit + 5),
      points: { increment: 1000 },
      bossDamages: { deleteMany: {} },
    },
  }));

  await traced('clanBoss.awardGold', () => tx.user.updateMany({
    where: { id: { in: rewardedUserIds } },
    data: { gold: { increment: gold } },
  }));

  await traced('clanBoss.createDefeatLogs', () => tx.log.createMany({
    data: bruteIds.map((id) => ({
      type: LogType.bossDefeat,
      gold,
      currentBruteId: id,
    })),
  }));

  await traced('clanBoss.createGoldLogs', () => tx.userLog.createMany({
    data: rewardedUserIds.map((userId) => ({
      type: UserLogType.GOLD_WIN,
      userId,
      gold,
    })),
  }));

  return {
    damage: result.damage,
    gold,
    rewardedUserIds,
  };
};

import { AchievementsStore, TournamentAchievements } from '@labrute/core';
import {
  AchievementName, Prisma,
} from '@labrute/prisma';
import { traced } from '../trace.js';
import { DISCORD, LOGGER } from '../../context.js';

export const updateAchievements = async (
  prisma: Pick<Prisma.TransactionClient, '$executeRaw'>,
  store: AchievementsStore,
  isTournamentFight: boolean,
  transactional = false,
) => {
  const bruteAchievements: [string, string, AchievementName, number][] = [];
  const bruteAchievementsTournamentRelated: [string, AchievementName, number][] = [];

  for (const [bruteId, bruteStore] of Object.entries(store)) {
    // Disable achievements for event or bot brutes
    if (bruteStore.eventId || !bruteStore.userId) {
      continue;
    }

    for (const [_name, count] of Object.entries(bruteStore.achievements)) {
      const achievementName = _name as AchievementName;

      if (isTournamentFight && TournamentAchievements.includes(achievementName)) {
        bruteAchievementsTournamentRelated.push([bruteId, achievementName, count]);
      } else {
        bruteAchievements.push([bruteId, bruteStore.userId, achievementName, count]);
      }
    }
  }

  try {
    if (bruteAchievementsTournamentRelated.length > 0) {
      const tournamentValues = bruteAchievementsTournamentRelated.map(([bruteId, name, count]) => Prisma.sql`(${bruteId}::uuid, ${name}::"AchievementName", ${count}::int, NOW())`);

      await traced('updateAchievements.updateTournamentAchievements', () => prisma.$executeRaw`
        INSERT INTO "TournamentAchievement"("bruteId", achievement, "achievementCount", date) VALUES
        ${Prisma.join(tournamentValues)}
        ON CONFLICT(achievement, "bruteId") DO UPDATE SET "achievementCount" = "TournamentAchievement"."achievementCount" + excluded."achievementCount";
      `);
    }
  } catch (error) {
    if (transactional || !(error instanceof Error)) {
      throw error;
    }

    LOGGER.log(`Error updating tournament achievements: ${error.message}`);
    DISCORD().sendError(error);
  }

  try {
    if (bruteAchievements.length > 0) {
      const achievementValues = bruteAchievements.map(([bruteId, userId, name, count]) => Prisma.sql`(${bruteId}::uuid, ${userId}::uuid, ${name}::"AchievementName", ${count}::int)`);

      await traced('updateAchievements.updateAchievements', () => prisma.$executeRaw`
        INSERT INTO "Achievement"("bruteId", "userId", name, count) VALUES
        ${Prisma.join(achievementValues)}
        ON CONFLICT(name, "bruteId") DO UPDATE SET count = CASE
        WHEN excluded.name = ${AchievementName.maxDamage}::"AchievementName" THEN
          GREATEST("Achievement".count, excluded.count)
        ELSE
          "Achievement".count + excluded.count
        END
        WHERE excluded.name <> ${AchievementName.maxDamage}::"AchievementName"
          OR excluded.count > "Achievement".count;
      `);
    }
  } catch (error) {
    if (transactional || !(error instanceof Error)) {
      throw error;
    }

    LOGGER.log(`Error updating achievements: ${error.message}`);
    DISCORD().sendError(error);
  }
};

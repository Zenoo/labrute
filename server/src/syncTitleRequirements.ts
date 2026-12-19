import { AchievementData, TitleRequirements } from '@labrute/core';
import {
  AchievementName, Prisma, type PrismaClient,
} from '@labrute/prisma';

export const syncTitleRequirements = async (prisma: PrismaClient) => {
  const values = Object.values(AchievementName).map((name) => {
    const scores = TitleRequirements[name];
    const useMax = Boolean(AchievementData[name].max);

    return Prisma.sql`(${name}::"AchievementName", ${scores}::integer[], ${useMax})`;
  });

  await prisma.$executeRaw`
    INSERT INTO "TitleRequirement" AS r (name, scores, "useMax")
    VALUES ${Prisma.join(values)}
    ON CONFLICT (name) DO UPDATE SET scores = excluded.scores, "useMax" = excluded."useMax"
    WHERE (r.scores, r."useMax") IS DISTINCT FROM (excluded.scores, excluded."useMax")
  `;
};

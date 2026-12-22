import { PrismaClient } from '@labrute/prisma';

export const awardTournamentAchievements = (prisma: PrismaClient, today: string) => prisma.$executeRaw`
  WITH due AS (
    DELETE FROM "TournamentAchievement" WHERE date < ${today}::date
    RETURNING "bruteId", "userId", achievement, "achievementCount"
  ), detached AS (
    INSERT INTO "Achievement" AS a ("userId", name, count)
    SELECT "userId", achievement, sum("achievementCount") FROM due
    WHERE "bruteId" IS NULL GROUP BY "userId", achievement
    ON CONFLICT ("userId", name) WHERE "bruteId" IS NULL DO UPDATE
    SET count = a.count + excluded.count
  )
  INSERT INTO "Achievement" AS a ("bruteId", "userId", name, count)
  SELECT b.id, b."userId", d.achievement, d."achievementCount"
  FROM due d JOIN "Brute" b ON b.id = d."bruteId"
  ON CONFLICT (name, "bruteId") DO UPDATE SET count = a.count + excluded.count
`;

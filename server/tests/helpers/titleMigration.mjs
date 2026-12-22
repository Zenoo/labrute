import { readFileSync } from 'node:fs';

export const applyAchievementMigration = async (prisma) => {
  const path = new URL('../../prisma/migrations/20261222150000_keep_player_achievements/migration.sql', import.meta.url);
  const sql = readFileSync(path, 'utf8').replace(/^BEGIN;|^COMMIT;/gm, '');

  await prisma.$transaction(async (tx) => {
    // Recreate the queue as it existed before the migration.
    await tx.$executeRaw`ALTER TABLE "TournamentAchievement" DROP COLUMN "userId", ALTER COLUMN "bruteId" SET NOT NULL`;

    for (const statement of sql.split(/(?=^(?:CREATE|ALTER|UPDATE|WITH) )/m)) {
      if (statement.replace(/^--.*$/gm, '').trim()) {
        await tx.$executeRawUnsafe(statement);
      }
    }
  });
};

const migration = new URL(
  '../../prisma/migrations/20261219120000_eternaltwin_titles/migration.sql',
  import.meta.url,
);

export const applyTitleMigration = async (prisma) => {
  // The isolated schema starts with Prisma's final tables, without migration triggers.
  await prisma.$executeRaw`DROP TABLE "TitleProgress", "TitleRequirement"`;

  // Prisma accepts one statement at a time. Keep PL/pgSQL bodies intact.
  for (const sql of readFileSync(migration, 'utf8').split(/(?=^(?:CREATE|ALTER) )/m)) {
    if (sql.replace(/^--.*$/gm, '').trim()) {
      await prisma.$executeRawUnsafe(sql);
    }
  }
};

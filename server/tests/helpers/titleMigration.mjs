import { readFileSync } from 'node:fs';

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

import { randomUUID } from 'node:crypto';
import { syncTitleRequirements } from '../lib/syncTitleRequirements.js';
import { applyTitleMigration } from './helpers/titleMigration.mjs';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

const fixture = await createSecurityDatabase();
const { prisma } = fixture;

try {
  await applyTitleMigration(prisma);

  const users = Array.from({ length: 200 }, (_, index) => ({
    id: randomUUID(),
    name: `Bench${index}`,
  }));

  await prisma.user.createMany({ data: users });
  await prisma.brute.createMany({
    data: users.map(({ id, name }) => ({
      id: randomUUID(),
      name,
      gender: 'male',
      userId: id,
    })),
  });

  await syncTitleRequirements(prisma);
  await prisma.$executeRaw`
    CREATE TABLE samples AS
    SELECT id AS brute, "userId" AS owner, stat, row_number() OVER (ORDER BY id, stat) AS n
    FROM "Brute" CROSS JOIN unnest(ARRAY['wins','defeats','maxDamage','flawless',
      'winWith1HP','steal2Weapons','hpHealed','maxLevel']::"AchievementName"[]) stat
  `;

  const insert = (size) => `INSERT INTO "Achievement" ("bruteId", "userId", name, count)
    SELECT brute, owner, stat, 1 FROM samples WHERE n <= ${size}
    ON CONFLICT (name, "bruteId") DO UPDATE SET count =
      CASE WHEN excluded.name = 'maxDamage' THEN greatest("Achievement".count, excluded.count)
      ELSE "Achievement".count + excluded.count END
    WHERE excluded.name <> 'maxDamage' OR excluded.count > "Achievement".count`;

  await prisma.$executeRawUnsafe(insert(1600));

  for (const table of ['samples', '"Achievement"', '"TitleProgress"', '"TitleRequirement"']) {
    await prisma.$executeRawUnsafe(`ANALYZE ${table}`);
  }

  for (const [label, sql] of [
    ['fight (8)', insert(8)],
    ['bulk (1600)', insert(1600)],
    ['unchanged (1600)', 'UPDATE "Achievement" SET count = count'],
  ]) {
    const times = {
      ENABLE: [],
      DISABLE: [],
    };

    // Alternate samples to distribute cache warmup and table churn across both modes.
    for (let i = 0; i < 18; i++) {
      const mode = i % 2 ? 'DISABLE' : 'ENABLE';

      await prisma.$executeRawUnsafe(`ALTER TABLE "Achievement" ${mode} TRIGGER USER`);
      const [row] = await prisma.$queryRawUnsafe(`EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ${sql}`);
      const [result] = row['QUERY PLAN'];

      times[mode].push(result['Execution Time']);
    }

    const median = (values) => values.sort((a, b) => a - b)[4];

    console.log(label, 'median ms', {
      withoutTrigger: median(times.DISABLE),
      withTrigger: median(times.ENABLE),
    });
  }
} finally {
  await fixture.close();
}

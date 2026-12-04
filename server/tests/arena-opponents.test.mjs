import { ARENA_OPPONENTS_COUNT } from '@labrute/core';
import { PrismaClient } from '@labrute/prisma';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getOpponents, getReplacementOpponentId } from '../lib/utils/brute/getOpponents.js';

const databaseUrl = process.env.ARENA_OPPONENTS_TEST_DATABASE_URL;

test('arena sampling caps dense pools and fills sparse pools across UUID ranges and levels', {
  skip: !databaseUrl,
}, async () => {
  const url = new URL(databaseUrl);

  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  assert.equal(url.pathname, '/labrute_arena_opponents_test');

  const prisma = new PrismaClient({ datasourceUrl: url.href });
  const rollback = new Error('Roll back arena test fixtures');

  try {
    await assert.rejects(() => prisma.$transaction(async (tx) => {
      await tx.brute.createMany({
        data: [
          // Both ends of the UUID range, with a pivot generated as UUID v4.
          {
            id: '00000000-0000-0000-0000-000000000001',
            name: 'Zulu',
            level: 20,
            gender: 'female',
            skills: ['shield'],
            weapons: ['axe'],
            pets: ['dog1'],
          },
          {
            id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
            name: 'Yankee',
            level: 20,
            gender: 'male',
          },
          {
            name: 'Xray',
            level: 20,
            gender: 'male',
          },
          {
            name: 'Deleted',
            level: 20,
            gender: 'male',
            deletedAt: new Date(),
          },
          {
            name: 'Alpha',
            level: 19,
            gender: 'male',
          },
          {
            name: 'Bravo',
            level: 18,
            gender: 'male',
          },
          {
            name: 'TooLow',
            level: 17,
            gender: 'male',
          },
          {
            name: 'TooHigh',
            level: 21,
            gender: 'male',
          },
          ...Array.from({ length: 10 }, (_, index) => ({
            name: `Dense${index}`,
            level: 30,
            gender: 'male',
          })),
          {
            name: 'LowerDense',
            level: 29,
            gender: 'male',
          },
        ],
      });

      const sparse = await getOpponents(tx, {
        name: 'Xray',
        level: 20,
      });

      assert.deepEqual(sparse.map((opponent) => opponent.name), ['Alpha', 'Bravo', 'Yankee', 'Zulu']);
      assert.deepEqual(
        await tx.brute.findUnique({
          where: { id: sparse[3].id },
          select: Object.fromEntries(Object.keys(sparse[3]).map((key) => [key, true])),
        }),
        sparse[3],
      );
      assert.deepEqual(await getOpponents(tx, {
        name: 'Empty',
        level: 50,
      }), []);

      const dense = await getOpponents(tx, {
        name: 'Dense0',
        level: 30,
      });

      assert.equal(dense.length, ARENA_OPPONENTS_COUNT);
      assert.equal(new Set(dense.map((opponent) => opponent.id)).size, ARENA_OPPONENTS_COUNT);
      assert.ok(dense.every((opponent) => opponent.level === 30 && opponent.name !== 'Dense0'));

      const replacementId = await getReplacementOpponentId(tx, {
        name: 'Xray',
        level: 20,
        opponents: [{ name: 'Yankee' }, { name: 'Zulu' }],
      }, 19);

      const replacement = await tx.brute.findUnique({ where: { id: replacementId } });

      assert.ok(['Bravo', 'TooLow'].includes(replacement.name));

      throw rollback;
    }), (error) => error === rollback);
  } finally {
    await prisma.$disconnect();
  }
});

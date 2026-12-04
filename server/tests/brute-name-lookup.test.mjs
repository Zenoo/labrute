import { PrismaClient } from '@labrute/prisma';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { adminGridQuery } from '../lib/utils/adminGridQuery.js';
import { ilike } from '../lib/utils/ilike.js';

const databaseUrl = process.env.BRUTE_NAME_TEST_DATABASE_URL;

test('exact brute name lookups preserve case-insensitivity and treat patterns literally', {
  skip: !databaseUrl,
}, async () => {
  const url = new URL(databaseUrl);

  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  assert.equal(url.pathname, '/labrute_brute_name_test');

  const prisma = new PrismaClient({
    datasourceUrl: url.href,
    omit: { brute: { nameLower: true } },
  });

  const rollback = new Error('Roll back name test fixtures');

  try {
    await assert.rejects(() => prisma.$transaction(async (tx) => {
      await tx.brute.createMany({
        data: [
          {
            name: 'Has%Sign',
            gender: 'male',
          },
          {
            name: 'HasXSign',
            gender: 'male',
          },
          {
            name: 'Has\\Slash',
            gender: 'male',
          },
          {
            name: 'HasSlash',
            gender: 'male',
          },
          {
            name: 'Has_Slash',
            gender: 'male',
          },
          {
            name: '___',
            gender: 'male',
          },
          {
            name: 'Gone',
            gender: 'male',
            deletedAt: new Date(),
          },
        ],
      });

      for (const [input, name] of [
        ['HAS%SIGN', 'Has%Sign'],
        ['HAS\\SLASH', 'Has\\Slash'],
        ['HAS_SLASH', 'Has_Slash'],
        ['___', '___'],
      ]) {
        assert.deepEqual(await tx.brute.findFirst({
          where: {
            deletedAt: null,
            nameLower: input.toLowerCase(),
          },
          select: { name: true },
        }), { name });
        assert.deepEqual(await tx.brute.findMany({
          where: {
            deletedAt: null,
            name: ilike(input),
          },
          select: { name: true },
        }), [{ name }]);
      }

      assert.equal(await tx.brute.count({
        where: {
          nameLower: 'gone',
          deletedAt: null,
        },
      }), 0);
      assert.equal(await tx.brute.count({ where: { nameLower: 'gone' } }), 1);
      assert.equal(await tx.brute.count({ where: { nameLower: 'has%' } }), 0);

      const owner = await tx.user.create({
        data: {
          id: randomUUID(),
          connexionToken: randomUUID(),
          name: 'Owner',
          brutes: {
            create: {
              name: 'BeforeRename',
              gender: 'male',
            },
          },
        },
        include: { brutes: true },
      });

      assert.equal(Object.hasOwn(owner.brutes[0], 'nameLower'), false);

      await tx.brute.update({
        where: { id: owner.brutes[0].id },
        data: { name: 'AfterRename' },
      });

      assert.equal(await tx.brute.count({ where: { nameLower: 'beforerename' } }), 0);
      assert.equal(await tx.user.count({
        where: { brutes: { some: { nameLower: 'afterrename' } } },
      }), 1);

      const grid = (operator, value) => adminGridQuery({
        filter: {
          field: 'name',
          operator,
          value,
        },
      }, { name: 'bruteName' }).where;

      assert.equal(await tx.brute.count({ where: grid('equals', 'HAS%SIGN') }), 1);
      assert.equal(await tx.brute.count({ where: grid('isAnyOf', ['HAS%SIGN', 'GONE']) }), 2);
      assert.equal(await tx.brute.count({ where: grid('doesNotEqual', 'GONE') }), 7);
      assert.equal(await tx.brute.count({ where: grid('contains', 'SLASH') }), 3);

      throw rollback;
    }), (error) => error === rollback);
  } finally {
    await prisma.$disconnect();
  }
});

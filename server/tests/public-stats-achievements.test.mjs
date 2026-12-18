import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

const userId = '11111111-1111-4111-8111-111111111111';
const bruteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const account = {
  id: userId,
  name: 'Account',
  brutes: [{ id: bruteId }],
};

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: {},
    LOGGER: {},
    DISCORD: () => ({}),
  },
});

const { Achievements } = await import('../lib/controllers/Achievements.js');
const { Users } = await import('../lib/controllers/Users.js');

const request = async (handler, body) => {
  const res = {
    code: 200,
    status(code) {
      this.code = code;

      return this;
    },
    send(data) {
      this.data = data;
    },
  };

  await handler({ body }, res);

  return res;
};

test('public stats rejects malformed IDs and invalid calendar periods before querying', async () => {
  const missing = await request(Users.getStats({}), undefined);

  const invalidBodies = [
    { userId: [userId] },
    {
      userId,
      bruteId: null,
    },
    {
      userId,
      month: 0,
    },
    {
      userId,
      year: null,
    },
    {
      userId,
      year: 2024.5,
    },
    {
      userId,
      year: 10000,
    },
    {
      userId,
      year: 2024,
      month: 12,
    },
  ];

  assert.equal(missing.code, 501);

  for (const body of invalidBodies) {
    const res = await request(Users.getStats({}), body);

    assert.equal(res.code, 500);
  }
});

test('public brute stats rejects a brute outside the requested account', async () => {
  const db = {
    user: {
      findFirst: async () => ({
        ...account,
        brutes: [],
      }),
    },
  };

  const res = await request(Users.getStats(db), {
    userId,
    bruteId,
  });

  assert.equal(res.code, 404);
});

test('historical January brute stats use the requested UTC year and scope both reads', async () => {
  const january = new Date('2024-01-01T00:00:00Z');

  const daily = {
    granularity: 'daily',
    date: january,
    wins: 3,
  };

  const current = {
    granularity: 'monthly',
    date: january,
    wins: 7,
  };

  const scope = {
    bruteId,
    brute: {
      userId,
      deletedAt: null,
    },
  };

  const db = {
    user: { findFirst: async () => account },
    bruteStats: {
      findMany: async ({ where }) => {
        assert.deepEqual(where, {
          ...scope,
          OR: [
            {
              granularity: 'daily',
              date: {
                gte: january,
                lte: new Date('2024-01-31T23:59:59.999Z'),
              },
            },
            {
              granularity: 'monthly',
              date: january,
            },
          ],
        });

        return [daily, current];
      },
    },
    bruteLevelUpStat: {
      findMany: async ({ where }) => {
        assert.deepEqual(where, {
          ...scope,
          date: january,
          granularity: 'monthly',
        });

        return [{
          choiceType: 'skill',
          choice: 'shield',
          offered: 2,
          picked: 1,
        }];
      },
    },
  };

  const res = await request(Users.getStats(db), {
    userId,
    bruteId: bruteId.toUpperCase(),
    year: 2024,
    month: 0,
  });

  assert.equal(res.code, 200);
  assert.deepEqual(res.data.daily, [daily]);
  assert.deepEqual(res.data.current.levelUp.skill.shield, {
    offered: 2,
    picked: 1,
  });
});

test('all-time stats select a 365-day window and the canonical rollup', async () => {
  const rollupDate = new Date('9999-12-31T00:00:00Z');

  const db = {
    user: { findFirst: async () => account },
    userStats: {
      findMany: async ({ where }) => {
        assert.equal(where.userId, userId);
        assert.deepEqual(where.OR[1], {
          date: rollupDate,
          granularity: 'allTime',
        });

        const { gte, lte } = where.OR[0].date;

        assert.equal(lte.getTime() - gte.getTime(), 364 * 86400000);

        return [{
          date: rollupDate,
          granularity: 'allTime',
        }];
      },
    },
    userLevelUpStat: {
      findMany: async ({ where }) => {
        assert.deepEqual(where, {
          userId,
          date: rollupDate,
          granularity: 'allTime',
        });

        return [];
      },
    },
  };

  const res = await request(Users.getStats(db), { userId });

  assert.equal(res.code, 200);
  assert.deepEqual(res.data.daily, []);
  assert.equal(res.data.current.granularity, 'allTime');
});

test('public achievements aggregate one account and preserve maximum and cumulative counts', async () => {
  const db = {
    achievement: {
      groupBy: async (args) => {
        assert.deepEqual(args, {
          by: ['name'],
          where: { userId },
          _sum: { count: true },
          _max: { count: true },
        });

        return [
          {
            name: 'maxDamage',
            _sum: { count: 15 },
            _max: { count: 8 },
          },
          {
            name: 'wins',
            _sum: { count: 23 },
            _max: { count: 12 },
          },
        ];
      },
    },
  };

  const missing = await request(Achievements.getForUser({}), {});
  const invalid = await request(Achievements.getForUser({}), { userId: [userId] });
  const res = await request(Achievements.getForUser(db), { userId });

  assert.equal(missing.code, 501);
  assert.equal(invalid.code, 500);
  assert.equal(res.code, 200);
  assert.deepEqual(res.data, [
    {
      name: 'wins',
      count: 23,
    },
    {
      name: 'maxDamage',
      count: 8,
    },
  ]);
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mock, test } from 'node:test';

const alerts = [];

mock.module('../lib/context.js', {
  namedExports: {
    DISCORD: () => ({ sendError: (error) => alerts.push(error) }),
    GLOBAL: { config: { dinoRpgUrl: 'https://dinorpg.invalid' } },
    LOGGER: {},
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async () => ({ id: randomUUID() }) },
});
mock.module('node-fetch', {
  defaultExport: async () => new Response('private upstream details', { status: 503 }),
});

const { ClanWars } = await import('../lib/controllers/ClanWars.js');
const { Clans } = await import('../lib/controllers/Clans.js');
const { Fights } = await import('../lib/controllers/Fights.js');
const { Logs } = await import('../lib/controllers/Logs.js');
const { Notifications } = await import('../lib/controllers/Notifications.js');
const { Users } = await import('../lib/controllers/Users.js');

const invoke = async (handler, req) => {
  const res = {
    status(code) {
      this.code = code;

      return this;
    },
    send(body) {
      this.body = body;
    },
  };

  await handler(req, res);

  return res;
};

test('invalid request IDs and page offsets are rejected before reaching Prisma', async () => {
  const db = new Proxy({}, {
    get(_target, key) {
      assert.fail(`Prisma should not be used for invalid input (${String(key)})`);
    },
  });

  const id = randomUUID();

  const invalidCases = [
    [Users.isDoneForToday, { params: { userId: 'invalid' } }],
    [Fights.get, { params: { id: 'invalid' } }],
    [Fights.toggleFavorite, { params: { id: 'invalid' } }],
    [Notifications.setRead, { params: { id: 'invalid' } }],
    [ClanWars.get, {
      params: {
        clan: id,
        war: 'invalid',
      },
    }],
    [Clans.getThread, {
      params: {
        id,
        threadId: 'invalid',
      },
      query: { page: '1' },
    }],
    [Clans.getThread, {
      params: {
        id,
        threadId: id,
      },
      query: { page: '1.2' },
    }],
    [Clans.list, { query: { page: ['1', '2'] } }],
    [Clans.list, { query: { page: '300000000' } }],
    [Logs.getForUserFeed, { params: { page: 'invalid' } }],
    [Logs.getForUserFeed, { params: { page: '-1' } }],
  ];

  for (const [factory, req] of invalidCases) {
    assert.equal((await invoke(factory(db), req)).code, 400, alerts.at(-1)?.stack ?? factory.name);
  }

  assert.deepEqual(alerts, []);
});

test('the first user feed page remains zero-based', async () => {
  const db = {
    brute: { findMany: async () => [] },
    log: {
      async findMany({ skip }) {
        assert.equal(skip, 0);

        return [];
      },
    },
  };

  assert.equal((await invoke(Logs.getForUserFeed(db), { params: { page: '0' } })).code, 200);
});

test('unexpected DinoRPG response text is kept out of the API response', async () => {
  const db = { user: { findFirst: async () => ({ dinorpgDone: null }) } };
  const res = await invoke(Users.getDinoRpgRewards(db), {});

  assert.equal(res.code, 500);
  assert.doesNotMatch(res.body, /private upstream details/);
  assert.deepEqual(alerts, []);
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
import {
  getBruteGoldValue, getRandomBody, getRandomColors, NEW_BRUTE_BASE_COST,
} from '@labrute/core';
import i18next from 'i18next';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: {},
    LOGGER: { log() {} },
    DISCORD: () => ({ sendError() {} }),
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async (_prisma, req) => req.user },
});

const { Brutes } = await import('../lib/controllers/Brutes.js');
const { Users } = await import('../lib/controllers/Users.js');
const enabled = Boolean(process.env.OBSERVATION_TEST_DATABASE_URL);
let fixture;
let db;

before(async () => {
  if (enabled) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: {} } },
    });
    fixture = await createSecurityDatabase();
    db = fixture.prisma;
  }
});
after(async () => fixture?.close());

const randomName = () => randomUUID().replaceAll('-', '').slice(0, 12);

const createUser = (fields = {}) => db.user.create({
  data: {
    id: randomUUID(),
    name: 'Brute owner',
    ...fields,
  },
});

const createBrute = (user, fields = {}) => db.brute.create({
  data: {
    name: randomName(),
    gender: 'male',
    userId: user.id,
    ...fields,
  },
});

const invoke = async (handler, req) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;

      return this;
    },
    send(body) {
      this.body = body;
    },
  };

  await handler(req, res);

  return res;
};

const create = (user, name = randomName()) => invoke(Brutes.create(db), {
  user,
  body: {
    name,
    gender: 'male',
    body: getRandomBody('male'),
    colors: getRandomColors('male'),
    master: null,
    eventId: null,
  },
});

test('simultaneous creations consume the last free slot only once', { skip: !enabled }, async () => {
  const user = await createUser({ bruteLimit: 1 });
  const results = await Promise.all([create(user), create(user)]);

  assert.deepEqual(results.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  assert.equal(await db.brute.count({ where: { userId: user.id } }), 1);
});

test('a concurrent name collision rolls back payment for the losing account', { skip: !enabled }, async () => {
  const name = `B${randomName()}`;

  const [first, second] = await Promise.all([
    createUser({
      bruteLimit: 0,
      gold: NEW_BRUTE_BASE_COST,
    }),
    createUser({
      bruteLimit: 0,
      gold: NEW_BRUTE_BASE_COST,
    }),
  ]);

  const results = await Promise.all([create(first, name), create(second, name.toLowerCase())]);
  const [winner, loser] = results[0].statusCode === 200 ? [first, second] : [second, first];

  assert.deepEqual(results.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  assert.equal(results.find(({ statusCode }) => statusCode === 409).body, 'nameAlreadyTaken');
  assert.deepEqual(await db.user.findUnique({
    where: { id: loser.id },
    select: {
      gold: true,
      bruteLimit: true,
    },
  }), {
    gold: NEW_BRUTE_BASE_COST,
    bruteLimit: 0,
  });
  assert.equal(await db.userLog.count({ where: { userId: loser.id } }), 0);
  assert.deepEqual(await db.user.findUnique({
    where: { id: winner.id },
    select: {
      gold: true,
      bruteLimit: true,
    },
  }), {
    gold: 0,
    bruteLimit: 1,
  });

  const saved = await db.brute.findFirstOrThrow({
    where: { userId: winner.id },
    include: {
      startingStats: true,
      destinyChoices: true,
    },
  });

  assert.ok(saved.startingStats);
  assert.equal(saved.destinyChoices.length, 1);
});

test('a transfer and a creation share the recipient slot check', { skip: !enabled }, async () => {
  const fingerprints = ['shared-device'];

  const [sender, recipient] = await Promise.all([
    createUser({
      fingerprints,
      createdAt: new Date('2026-04-19'),
    }),
    createUser({
      fingerprints,
      bruteLimit: 1,
    }),
  ]);

  const brute = await createBrute(sender);

  const results = await Promise.all([
    create(recipient),
    invoke(Users.transferBrute(db), {
      user: sender,
      body: {
        bruteId: brute.id,
        targetUserId: recipient.id,
      },
    }),
  ]);

  assert.deepEqual(results.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  assert.equal(await db.brute.count({
    where: {
      userId: recipient.id,
      deletedAt: null,
    },
  }), 1);
});

test('a soft-deleted name can be reused and restore skips occupied suffixes', { skip: !enabled }, async () => {
  const [original, replacement] = await Promise.all([createUser(), createUser()]);
  const name = `B${randomName()}`;

  const deleted = await createBrute(original, {
    name,
    deletedAt: new Date(),
  });

  await createBrute(original, { name: `${name.toUpperCase()}_restored` });

  assert.equal((await create(replacement, name.toLowerCase())).statusCode, 200);

  const restored = await invoke(Brutes.restore(db), {
    user: original,
    params: { id: deleted.id },
  });

  assert.equal(restored.statusCode, 200);

  const brute = await db.brute.findUniqueOrThrow({
    where: { id: deleted.id },
    include: { inventory: true },
  });

  assert.equal(brute.deletedAt, null);
  assert.equal(brute.name, `${name}_restored_2`);
  assert.deepEqual(brute.inventory.map(({ type, count }) => ({
    type,
    count,
  })), [
    {
      type: 'nameChange',
      count: 1,
    },
  ]);
});

test('competing case-insensitive renames consume only the winning token', { skip: !enabled }, async () => {
  const name = `B${randomName()}`;
  const users = await Promise.all([createUser(), createUser()]);

  const brutes = await Promise.all(users.map((user) => createBrute(user, {
    inventory: {
      create: {
        type: 'nameChange',
        count: 1,
      },
    },
  })));

  const results = await Promise.all(brutes.map((brute, index) => invoke(Brutes.changeName(db), {
    user: users[index],
    params: {
      name: brute.name,
      newName: index === 0 ? name : name.toLowerCase(),
    },
  })));

  const lostIndex = results.findIndex(({ statusCode }) => statusCode === 403);

  assert.deepEqual(results.map(({ statusCode }) => statusCode).sort(), [200, 403]);
  assert.equal(await db.inventoryItem.count({
    where: {
      bruteId: brutes[lostIndex].id,
      type: 'nameChange',
      count: 1,
    },
  }), 1);
  assert.equal(await db.inventoryItem.count({
    where: {
      bruteId: brutes[1 - lostIndex].id,
      type: 'nameChange',
    },
  }), 0);
});

test('an overlapping sacrifice cannot award twice or delete a recreated brute', {
  skip: !enabled,
  timeout: 10000,
}, async () => {
  const [user, masterOwner] = await Promise.all([createUser(), createUser()]);
  const master = await createBrute(masterOwner, { pupilsCount: 1 });

  const clan = await db.clan.create({
    data: {
      name: randomName(),
      points: 200,
    },
  });

  const brute = await createBrute(user, {
    createdAt: new Date('2025-01-01'),
    level: 10,
    masterId: master.id,
    clanId: clan.id,
  });

  const pupil = await createBrute(masterOwner, { masterId: brute.id });
  const { promise: resolved, resolve: markResolved } = Promise.withResolvers();
  const { promise: ready, resolve: resume } = Promise.withResolvers();

  const delayedClient = db.$extends({
    query: {
      brute: {
        async findFirst({ args, query }) {
          const target = await query(args);

          markResolved();
          await ready;

          return target;
        },
      },
    },
  });

  const request = {
    user,
    params: { name: brute.name },
  };

  const delayed = invoke(Brutes.sacrifice(delayedClient), request);

  try {
    await resolved;
    const result = await invoke(Brutes.sacrifice(db), request);

    assert.equal(result.statusCode, 200);
    assert.deepEqual(result.body, { gold: getBruteGoldValue(brute) });

    const recreated = await create(user, brute.name.toUpperCase());

    assert.equal(recreated.statusCode, 200);
    assert.notEqual(recreated.body.brute.id, brute.id);
  } finally {
    resume();
  }

  const rejected = await delayed;

  assert.equal(rejected.statusCode, 404);
  assert.equal(rejected.body, 'bruteNotFound');
  const updatedUser = await db.user.findUniqueOrThrow({ where: { id: user.id } });

  assert.equal(updatedUser.gold, getBruteGoldValue(brute));
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: master.id } })).pupilsCount, 0);
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: pupil.id } })).masterId, null);
  assert.equal((await db.clan.findUniqueOrThrow({ where: { id: clan.id } })).points, 100);
  assert.equal(await db.brute.count({
    where: {
      userId: user.id,
      deletedAt: null,
    },
  }), 1);
  assert.equal(await db.userLog.count({
    where: {
      userId: user.id,
      type: 'GOLD_WIN',
    },
  }), 1);
  assert.equal(await db.userLog.count({
    where: {
      bruteId: brute.id,
      type: 'SACRIFICE_BRUTE',
    },
  }), 1);
  assert.equal((await db.achievement.findFirstOrThrow({
    where: {
      userId: user.id,
      name: 'sacrifice',
    },
  })).count, 1);
});

test('a failed sacrifice log rolls back the deletion and reward', { skip: !enabled }, async () => {
  const user = await createUser();

  const brute = await createBrute(user, {
    createdAt: new Date('2025-01-01'),
    level: 10,
  });

  const rejectingClient = db.$extends({
    query: {
      userLog: {
        createMany() {
          throw new Error('Sacrifice log write failed');
        },
      },
    },
  });

  const request = {
    user,
    params: { name: brute.name },
  };

  const result = await invoke(Brutes.sacrifice(rejectingClient), request);

  assert.equal(result.statusCode, 500);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gold, 0);
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: brute.id } })).deletedAt, null);
  assert.equal(await db.userLog.count({ where: { userId: user.id } }), 0);
  assert.equal(await db.achievement.count({
    where: {
      userId: user.id,
      name: 'sacrifice',
    },
  }), 0);
  assert.equal((await invoke(Brutes.sacrifice(db), request)).statusCode, 200);
});

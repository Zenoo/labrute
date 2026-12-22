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
import { applyAchievementMigration, applyTitleMigration } from './helpers/titleMigration.mjs';
import { awardTournamentAchievements } from '../lib/utils/awardTournamentAchievements.js';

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
const { increaseAchievement } = await import('../lib/controllers/Achievements.js');
const { syncTitleRequirements } = await import('../lib/syncTitleRequirements.js');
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
    await applyTitleMigration(db);
    await syncTitleRequirements(db);
    await applyAchievementMigration(db);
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

const accountCounts = (client, userId) => client.achievement.findMany({
  where: {
    userId,
    bruteId: null,
  },
  select: {
    name: true,
    count: true,
  },
});

test('migration merges historical duplicates without requeuing player titles', { skip: !enabled }, async (t) => {
  const legacy = await createSecurityDatabase();
  const client = legacy.prisma;

  t.after(() => legacy.close());
  await applyTitleMigration(client);
  await syncTitleRequirements(client);
  const userId = randomUUID();

  await client.user.create({
    data: {
      id: userId,
      name: randomName(),
    },
  });

  const brute = await client.brute.create({
    data: {
      userId,
      gender: 'male',
      name: randomName(),
      deletedAt: new Date(),
    },
  });

  await client.achievement.createMany({
    data: [
      {
        userId,
        name: 'wins',
        count: 100,
      },
      {
        userId,
        name: 'wins',
        count: 125,
      },
      {
        userId,
        name: 'wins',
        count: 25,
        bruteId: brute.id,
      },
      {
        userId,
        name: 'maxDamage',
        count: 120,
      },
      {
        userId,
        name: 'maxDamage',
        count: 150,
        bruteId: brute.id,
      },
    ],
  });
  const progress = () => client.titleProgress.findMany({ orderBy: { id: 'asc' } });
  const before = await progress();

  await applyAchievementMigration(client);
  assert.deepEqual(await progress(), before);
  const counts = await accountCounts(client, userId);

  assert.equal(counts.length, 2);
  assert.deepEqual(Object.fromEntries(counts.map(({ name, count }) => [name, count])), {
    wins: 250,
    maxDamage: 150,
  });
});

test('bulk and permanent deletion consolidate counters and personal bests', { skip: !enabled }, async () => {
  const user = await createUser();
  const userId = user.id;
  const first = await createBrute(user);
  const second = await createBrute(user);
  const last = await createBrute(user);

  for (const [bruteId, count] of [[null, 100], [first.id, 125], [second.id, 50], [last.id, 25]]) {
    await db.achievement.createMany({
      data: [
        {
          userId,
          bruteId,
          name: 'wins',
          count,
        },
        {
          userId,
          bruteId,
          name: 'maxDamage',
          count,
        },
      ],
    });
  }

  const accountProgress = () => db.titleProgress.findMany({
    where: { userId },
    orderBy: { name: 'asc' },
  });

  const before = await accountProgress();

  await db.brute.updateMany({
    where: { id: { in: [first.id, second.id] } },
    data: { deletedAt: new Date() },
  });
  await db.brute.delete({ where: { id: last.id } });
  // Consolidation must not change pending deliveries or revision numbers.
  assert.deepEqual(await accountProgress(), before);
  const counts = await accountCounts(db, userId);

  assert.equal(counts.length, 2);
  assert.deepEqual(Object.fromEntries(counts.map(({ name, count }) => [name, count])), {
    wins: 300,
    maxDamage: 125,
  });

  const wins = await db.titleProgress.findFirstOrThrow({
    where: {
      userId,
      name: 'wins',
    },
  });

  assert.equal(wins.total, 300);
  assert.equal(wins.tier, 1);
});

test('a transfer keeps achievements with the sender and earned titles with the brute', { skip: !enabled }, async () => {
  const fingerprints = ['shared-device'];

  const sender = await createUser({
    fingerprints,
    createdAt: new Date('2026-04-19'),
  });

  const recipient = await createUser({ fingerprints });
  const brute = await createBrute(sender);

  const owner = {
    userId: sender.id,
    bruteId: brute.id,
  };

  await db.achievement.createMany({
    data: [
      {
        ...owner,
        name: 'wins',
        count: 500,
      },
      {
        ...owner,
        name: 'maxDamage',
        count: 200,
      },
      {
        userId: sender.id,
        name: 'maxDamage',
        count: 300,
      },
    ],
  });

  const progress = () => db.titleProgress.findMany({
    where: {
      OR: [
        { userId: { in: [sender.id, recipient.id] } },
        { bruteId: brute.id },
      ],
    },
    orderBy: { id: 'asc' },
  });

  const before = await progress();

  assert.ok(before.some((row) => row.bruteId === brute.id && row.tier > 0));

  const queueWin = (achievementCount) => db.tournamentAchievement.create({
    data: {
      bruteId: brute.id,
      achievement: 'wins',
      date: new Date('2026-04-20'),
      achievementCount,
    },
  });

  await queueWin(5);

  const result = await invoke(Users.transferBrute(db), {
    user: sender,
    body: {
      bruteId: brute.id,
      targetUserId: recipient.id,
    },
  });

  assert.equal(result.statusCode, 200);
  assert.deepEqual(await progress(), before);
  assert.equal((await accountCounts(db, sender.id)).find((row) => row.name === 'maxDamage').count, 300);
  assert.equal(await db.achievement.count({
    where: {
      userId: sender.id,
      bruteId: null,
    },
  }), 2);

  await increaseAchievement(db, recipient.id, brute.id, 'wins');

  const wins = await db.achievement.findFirstOrThrow({
    where: {
      bruteId: brute.id,
      name: 'wins',
    },
  });

  assert.equal(wins.userId, recipient.id);
  assert.equal(wins.count, 1);
  await queueWin(2);
  await awardTournamentAchievements(db, '2026-04-20');
  assert.equal(await db.tournamentAchievement.count(), 2);
  await awardTournamentAchievements(db, '2026-04-21');
  assert.equal((await accountCounts(db, sender.id)).find((row) => row.name === 'wins').count, 505);
  assert.equal((await db.achievement.findUniqueOrThrow({ where: { id: wins.id } })).count, 3);

  const recipientProgress = await db.titleProgress.findFirstOrThrow({
    where: {
      userId: recipient.id,
      name: 'wins',
    },
  });

  assert.equal(recipientProgress.total, 3);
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

  const original = await db.achievement.create({
    data: {
      userId: user.id,
      bruteId: brute.id,
      name: 'wins',
      count: 100,
    },
  });

  const saved = () => db.achievement.findUniqueOrThrow({ where: { id: original.id } });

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
  assert.deepEqual(await saved(), original);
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
  assert.deepEqual(await saved(), {
    ...original,
    bruteId: null,
  });
});

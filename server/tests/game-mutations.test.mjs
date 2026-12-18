import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
import {
  EventFreeResets, getMaxFightsPerDay, getRandomBody, getRandomColors,
  getXPNeeded, pets, RESET_PRICE,
} from '@labrute/core';
import i18next from 'i18next';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: { config: { dinoRpgUrl: 'https://dinorpg.invalid' } },
    LOGGER: { log() {} },
    DISCORD: () => ({
      sendError() {},
      sendRankUpNotification() {},
      sendAscendNotification() {},
    }),
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async (_prisma, req) => req.user },
});
mock.module('node-fetch', {
  defaultExport: async () => new Response('true'),
});
mock.module('../lib/utils/ServerState.js', {
  namedExports: { ServerState: { getModifiers: async () => ({}) } },
});
mock.module('../lib/utils/stats/updateStats.js', {
  namedExports: {
    increaseStats() {},
    increaseLevelUpStats() {},
  },
});

const { Brutes } = await import('../lib/controllers/Brutes.js');
const { Clans } = await import('../lib/controllers/Clans.js');
const { Users } = await import('../lib/controllers/Users.js');
const { Fights } = await import('../lib/controllers/Fights.js');
const { claimFightCredit } = await import('../lib/utils/fight/claimFightCredit.js');
const skip = !process.env.OBSERVATION_TEST_DATABASE_URL;
let fixture;
let db;

before(async () => {
  if (!skip) {
    await i18next.init({
      lng: 'en',
      resources: { en: { translation: {} } },
    });
    fixture = await createSecurityDatabase();
    db = fixture.prisma;
  }
});
after(async () => fixture?.close());

const createUser = (gold = 0) => db.user.create({
  data: {
    id: randomUUID(),
    name: 'Player',
    gold,
  },
});

const statChoice = {
  type: 'stats',
  stat1: 'strength',
  stat1Value: 2,
};

const createBrute = (user, fields = {}) => db.brute.create({
  data: {
    name: randomUUID().slice(0, 12),
    gender: 'male',
    userId: user.id,
    body: getRandomBody('male'),
    colors: getRandomColors('male'),
    destinyChoices: {
      create: {
        ...statChoice,
        path: [],
      },
    },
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

const statuses = (results) => results.map(({ statusCode }) => statusCode).sort();

test('DinoRPG commits one UTC-day reward, preserving credits spent by a concurrent fight', { skip }, async () => {
  const user = await createUser();
  const day = new Date();

  day.setUTCHours(0, 0, 0, 0);
  const earlierToday = new Date(day.getTime() + 1);

  const spent = await createBrute(user, {
    lastFight: earlierToday,
    fightsLeft: 2,
  });

  const fresh = await createBrute(user);
  const reward = () => invoke(Users.getDinoRpgRewards(db), { user });

  const [results] = await Promise.all([
    Promise.all([reward(), reward()]),
    db.$transaction((tx) => claimFightCredit(tx, {
      brute: spent,
      user,
      skills: {},
      kind: 'arena',
    }, day)),
  ]);

  assert.deepEqual(statuses(results), [200, 409], JSON.stringify(results.map(({ body }) => body)));
  const saved = await db.brute.findUniqueOrThrow({ where: { id: spent.id } });
  const initialized = await db.brute.findUniqueOrThrow({ where: { id: fresh.id } });

  assert.equal(saved.fightsLeft, 2);
  assert.equal(saved.lastFight.getTime(), day.getTime());
  assert.equal(initialized.fightsLeft, getMaxFightsPerDay({
    ...fresh,
    skills: {},
  }) + 1);
  assert.equal(initialized.lastFight.getTime(), day.getTime());
});

test('a failed DinoRPG grant rolls back the claim and earlier grants', { skip }, async () => {
  const user = await createUser();

  await Promise.all([createBrute(user), createBrute(user)]);

  let updated = 0;

  const failing = db.$extends({
    query: {
      brute: {
        async update({ args, query }) {
          updated += 1;

          if (updated === 2) {
            throw new Error('Second grant failed');
          }

          return query(args);
        },
      },
    },
  });

  const failed = await invoke(Users.getDinoRpgRewards(failing), { user });

  assert.equal(failed.statusCode, 500);
  assert.equal(updated, 2);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).dinorpgDone, null);
  assert.equal(await db.brute.count({
    where: {
      userId: user.id,
      lastFight: { not: null },
    },
  }), 0);
  assert.equal((await invoke(Users.getDinoRpgRewards(db), { user })).statusCode, 200);
});

test('fight favorites share a slot and refund it with membership', { skip }, async () => {
  const user = await createUser();

  const fightData = {
    winner: 'Winner',
    loser: 'Loser',
    steps: '[]',
    fighters: '[]',
  };

  const fights = await Promise.all([
    db.fight.create({ data: fightData }),
    db.fight.create({ data: fightData }),
  ]);

  const item = {
    type: 'favoriteFight',
    userId: user.id,
  };

  await db.inventoryItem.create({ data: item });

  const toggle = (id) => invoke(Fights.toggleFavorite(db), {
    user,
    params: { id },
  });

  const results = await Promise.all(fights.map(({ id }) => toggle(id)));

  assert.deepEqual(statuses(results), [200, 409]);
  const { id } = fights[results.findIndex((result) => result.statusCode === 200)];

  const row = () => db.fight.findUniqueOrThrow({
    where: { id },
    include: { _count: { select: { favoritedBy: true } } },
  });

  const slot = () => db.inventoryItem.findUniqueOrThrow({ where: { type_userId: item } });
  const favorite = await row();

  assert.equal(favorite.favoriteCount, 1);
  assert.equal(favorite._count.favoritedBy, 1);
  assert.equal((await slot()).count, 0);
  assert.equal((await toggle(id)).statusCode, 200);
  const unfavorited = await row();

  assert.equal(unfavorited.favoriteCount, 0);
  assert.equal(unfavorited._count.favoritedBy, 0);
  assert.equal((await slot()).count, 1);

  // Both toggles target the same row. The second must read membership after the first commits.
  assert.deepEqual(statuses(await Promise.all([toggle(id), toggle(id)])), [200, 200]);
  const toggledTwice = await row();

  assert.equal(toggledTwice.favoriteCount, 0);
  assert.equal(toggledTwice._count.favoritedBy, 0);
  assert.equal((await slot()).count, 1);
});

test('concurrent clan admissions see the same member limit', { skip }, async () => {
  const masterUser = await createUser();

  const group = await db.clan.create({
    data: {
      name: randomUUID(),
      limit: 2,
    },
  });

  const master = await createBrute(masterUser, { clanId: group.id });

  await db.clan.update({
    where: { id: group.id },
    data: { masterId: master.id },
  });

  const applicants = await Promise.all([createUser(), createUser()]);

  const brutes = await Promise.all(applicants.map((user) => createBrute(user, {
    wantToJoinClanId: group.id,
  })));

  const results = await Promise.all(brutes.map(({ name }) => invoke(Clans.accept(db), {
    user: masterUser,
    params: {
      id: group.id,
      brute: name,
    },
  })));

  assert.deepEqual(statuses(results), [200, 409]);
  assert.equal(await db.brute.count({ where: { clanId: group.id } }), 2);
  assert.equal(await db.brute.count({ where: { wantToJoinClanId: group.id } }), 1);
});

test('visual changes spend each brute entitlement once', { skip }, async () => {
  const user = await createUser();

  const brute = await createBrute(user, {
    inventory: { create: [{ type: 'customizationToken' }, { type: 'visualReset' }] },
  });

  const params = { name: brute.name };

  const unlock = (color) => invoke(Brutes.unlockColor(db), {
    user,
    params,
    body: {
      color,
      bodyPart: 'col0',
    },
  });

  const reset = () => invoke(Brutes.resetVisuals(db), {
    user,
    params,
    body: {
      colors: brute.colors,
      body: brute.body,
    },
  });

  assert.deepEqual(statuses(await Promise.all([unlock('#112233'), unlock('#445566')])), [200, 403]);
  assert.deepEqual(statuses(await Promise.all([reset(), reset()])), [200, 403]);
  assert.equal(await db.inventoryItem.count({ where: { bruteId: brute.id } }), 0);

  const unlocked = await db.unlockedColors.findFirstOrThrow({
    where: {
      bruteId: brute.id,
      bodyPart: 'col0',
    },
  });

  assert.equal(unlocked.colors.length, 1);
});

test('rank-up commits one transition, token, achievement, and log', { skip }, async () => {
  const user = await createUser();
  const brute = await createBrute(user, { canRankUpSince: new Date() });

  const rank = () => invoke(Brutes.rankUp(db), {
    user,
    params: { name: brute.name },
  });

  const results = await Promise.all([rank(), rank()]);

  assert.deepEqual(statuses(results), [200, 409]);

  const ranked = await db.brute.findUniqueOrThrow({
    where: { id: brute.id },
    include: { inventory: true },
  });

  assert.equal(ranked.ranking, brute.ranking - 1);
  assert.equal(ranked.canRankUpSince, null);
  assert.equal(ranked.inventory[0].count, 1);
  assert.equal(await db.achievement.count({
    where: {
      bruteId: brute.id,
      name: 'rankUp10',
    },
  }), 1);
  assert.equal(await db.log.count({
    where: {
      currentBruteId: brute.id,
      type: 'lvl',
    },
  }), 1);
});

test('ascension consumes eligibility once and applies the new pet modifier', { skip }, async () => {
  const user = await createUser();

  const brute = await createBrute(user, {
    ranking: 0,
    canRankUpSince: new Date(),
    pets: ['dog1'],
    destinyChoices: {
      create: {
        type: 'pet',
        pet: 'dog1',
        path: [],
      },
    },
  });

  await db.$executeRaw`UPDATE "Brute" SET "ascendedWeapons" = NULL WHERE id = ${brute.id}::uuid`;

  const request = {
    user,
    params: { name: brute.name },
    body: { data: { pet: 'dog1' } },
  };

  const ascend = () => invoke(Brutes.ascend(db), request);

  assert.deepEqual(statuses(await Promise.all([ascend(), ascend()])), [200, 409]);
  const saved = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.equal(saved.ascensions, 1);
  assert.deepEqual(saved.ascendedWeapons, []);
  assert.deepEqual(saved.ascendedPets, ['dog1']);
  assert.equal(saved.hpModifier, 1 - pets.dog1.hpMalus[0]);
  assert.equal(await db.log.count({
    where: {
      currentBruteId: brute.id,
      type: 'ascend',
    },
  }), 1);
});

test('level-up preserves existing choices and rejects a stale choice with XP still available', { skip }, async () => {
  const user = await createUser();
  const brute = await createBrute(user, { xp: getXPNeeded(2) + getXPNeeded(3) });

  const left = await db.destinyChoice.create({
    data: {
      ...statChoice,
      bruteId: brute.id,
      path: ['LEFT'],
    },
  });

  const request = {
    user,
    params: { name: brute.name },
  };

  const choices = () => invoke(Brutes.getLevelUpChoices(db), request);
  const results = await Promise.all([choices(), choices()]);

  assert.deepEqual(statuses(results), [200, 200]);
  assert.deepEqual(results[0].body, results[1].body);
  assert.equal(results[0].body.choices[0].id, left.id);
  await assert.rejects(() => db.destinyChoice.create({
    data: {
      ...statChoice,
      bruteId: brute.id,
      path: ['LEFT'],
    },
  }), { code: 'P2002' });

  const nextChoice = await db.destinyChoice.create({
    data: {
      ...statChoice,
      bruteId: brute.id,
      path: ['LEFT', 'LEFT'],
    },
  });

  const level = () => invoke(Brutes.levelUp(db), {
    ...request,
    body: { choiceId: left.id },
  });

  assert.deepEqual(statuses(await Promise.all([level(), level()])), [200, 409]);
  const staleChoice = await level();

  assert.equal(staleChoice.statusCode, 404, staleChoice.body);

  const saved = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.equal(saved.level, 2);
  assert.equal(saved.xp, getXPNeeded(3));
  assert.deepEqual(saved.destinyPath, ['LEFT']);
  assert.equal(await db.log.count({
    where: {
      currentBruteId: brute.id,
      type: 'up',
    },
  }), 1);

  const nextLevel = await invoke(Brutes.levelUp(db), {
    ...request,
    body: { choiceId: nextChoice.id },
  });

  assert.equal(nextLevel.statusCode, 200);
  assert.deepEqual(nextLevel.body.destinyPath, ['LEFT', 'LEFT']);
});

test('paid resets share gold and the last free event reset is consumed once', { skip }, async () => {
  const user = await createUser(RESET_PRICE);
  const [first, second] = await Promise.all([createBrute(user), createBrute(user)]);

  const reset = (brute) => invoke(Brutes.reset(db), {
    user,
    params: { name: brute.name },
  });

  const results = await Promise.all([reset(first), reset(second)]);

  assert.deepEqual(statuses(results), [200, 409]);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gold, 0);
  assert.equal(await db.userLog.count({
    where: {
      userId: user.id,
      type: 'GOLD_LOSS',
    },
  }), 1);

  const event = await db.event.create({ data: { maxLevel: 10 } });

  const eventBrute = await createBrute(user, {
    eventId: event.id,
    resets: EventFreeResets - 1,
  });

  assert.deepEqual(statuses(await Promise.all([reset(eventBrute), reset(eventBrute)])), [200, 409]);
  const saved = await db.brute.findUniqueOrThrow({ where: { id: eventBrute.id } });

  assert.equal(saved.resets, EventFreeResets);
});

test('failure after charging a paid reset rolls back gold, log, and progression', { skip }, async () => {
  const user = await createUser(RESET_PRICE);
  const brute = await createBrute(user, { level: 10 });

  const failing = db.$extends({
    query: {
      achievement: {
        create() {
          throw new Error('Reset achievement failed');
        },
      },
    },
  });

  const result = await invoke(Brutes.reset(failing), {
    user,
    params: { name: brute.name },
  });

  assert.equal(result.statusCode, 500);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gold, RESET_PRICE);
  assert.equal(await db.userLog.count({ where: { userId: user.id } }), 0);
  const saved = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.equal(saved.level, 10);
  assert.equal(saved.resets, 0);
});

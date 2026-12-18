import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
import { ClanWarMaxParticipants } from '@labrute/core';
import i18next from 'i18next';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', {
  namedExports: {
    DISCORD: () => ({ sendError() {} }),
    GLOBAL: {},
    LOGGER: { log() {} },
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async (_db, req) => req.user },
});
mock.module('../lib/utils/stats/updateStats.js', {
  namedExports: { increaseStats() {} },
});

const fightData = {
  winner: 'Winner',
  loser: 'Loser',
  steps: '[]',
  fighters: '[]',
};

const simulate = mock.fn(async ({ team1 }) => ({
  data: {
    ...fightData,
    winnerId: team1.brutes[0].id,
  },
}));

mock.module('../lib/utils/fight/generateFight.js', {
  namedExports: { generateFightWithRetry: simulate },
});

const { ClanWars } = await import('../lib/controllers/ClanWars.js');
const { processClanWarFight } = await import('../lib/utils/clan/processClanWarFight.js');
const skip = !process.env.OBSERVATION_TEST_DATABASE_URL;
const today = new Date('2026-02-02');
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

const name = () => randomUUID().slice(0, 12);

const makeUser = () => db.user.create({
  data: {
    id: randomUUID(),
    name: name(),
  },
});

const makeBrute = (clanId, fields = {}) => db.brute.create({
  data: {
    clanId,
    name: name(),
    gender: 'male',
    ...fields,
  },
});

const makeWar = async (status = 'ongoing') => {
  const [user, delegate] = await Promise.all([makeUser(), makeUser()]);

  const [attacker, defender] = await Promise.all([
    db.clan.create({ data: { name: name() } }),
    db.clan.create({ data: { name: name() } }),
  ]);

  const [master, role] = await Promise.all([
    makeBrute(attacker.id, { userId: user.id }),
    db.clanRole.create({
      data: {
        name: 'Delegate',
        clanId: attacker.id,
        permissions: ['canSelectWarFighters'],
      },
    }),
  ]);

  await Promise.all([
    db.clan.update({
      where: { id: attacker.id },
      data: { masterId: master.id },
    }),
    makeBrute(attacker.id, {
      userId: delegate.id,
      clanRoleId: role.id,
    }),
  ]);

  const war = await db.clanWar.create({
    data: {
      attackerId: attacker.id,
      defenderId: defender.id,
      status,
      date: new Date('2026-02-01'),
    },
  });

  return {
    war,
    user,
    delegate,
    attacker,
    defender,
  };
};

const toggle = async (war, user, fighter, day = 1, add = 'true') => {
  const res = {
    status(code) {
      this.code = code;

      return this;
    },
    send(body) {
      this.body = body;
    },
  };

  await ClanWars.toggleFighter(db)({
    user,
    body: {
      clan: war.attackerId,
      war: war.id,
      fighter: fighter.id,
      add,
      day,
    },
  }, res);

  return res;
};

const makeRoster = (war, attackers, day = 1) => db.clanWarFighters.create({
  data: {
    clanWarId: war.id,
    day,
    attackers: { connect: attackers.map(({ id }) => ({ id })) },
  },
});

const readRoster = (war, day = 1) => db.clanWarFighters.findUniqueOrThrow({
  where: {
    clanWarId_day: {
      clanWarId: war.id,
      day,
    },
  },
  include: {
    attackers: true,
    defenders: true,
  },
});

test('one slot remains available to concurrent roster edits by different users', { skip }, async () => {
  const {
    war, user, delegate, attacker,
  } = await makeWar();

  const fighters = await Promise.all(Array.from(
    { length: ClanWarMaxParticipants + 1 },
    () => makeBrute(attacker.id),
  ));

  const selected = fighters.slice(2);
  const [first, second] = fighters;

  await makeRoster(war, selected);

  const responses = await Promise.all([
    toggle(war, user, first),
    toggle(war, delegate, second),
  ]);

  assert.deepEqual(responses.map(({ code }) => code).sort(), [200, 409]);
  assert.equal((await readRoster(war)).attackers.length, ClanWarMaxParticipants);
  assert.equal((await toggle(war, user, selected[0])).code, 200);
});

test('pending wars reject roster edits', { skip }, async () => {
  const {
    war, user, attacker,
  } = await makeWar('pending');

  const brute = await makeBrute(attacker.id);

  assert.equal((await toggle(war, user, brute)).code, 404);
  assert.equal(await db.clanWarFighters.count({ where: { clanWarId: war.id } }), 0);
});

test('the daily fight caps old rosters and skips deleted or previously used fighters', { skip }, async () => {
  const {
    war, user, attacker, defender,
  } = await makeWar();

  const active = await Promise.all(Array.from(
    { length: ClanWarMaxParticipants + 1 },
    () => makeBrute(attacker.id),
  ));

  const deleted = await makeBrute(attacker.id, { deletedAt: new Date() });
  const used = await makeBrute(attacker.id);

  await makeBrute(defender.id);
  await makeRoster(war, [used], 1);
  await makeRoster(war, [...active, deleted, used], 2);
  await db.fight.create({
    data: {
      ...fightData,
      clanWarId: war.id,
      date: new Date('2026-02-01'),
    },
  });

  const generated = await Promise.all([
    processClanWarFight(db, war.id, today, {}),
    processClanWarFight(db, war.id, today, {}),
  ]);

  assert.deepEqual(generated.sort(), [false, true]);

  const simulated = simulate.mock.calls.at(-1).arguments[0];
  const roster = await readRoster(war, 2);
  const attackerIds = simulated.team1.brutes.map(({ id }) => id);

  assert.equal(attackerIds.length, ClanWarMaxParticipants);
  assert.ok(attackerIds.every((id) => id !== deleted.id && id !== used.id));
  assert.deepEqual(roster.attackers.map(({ id }) => id).sort(), [...attackerIds].sort());
  assert.equal(roster.defenders.length, 1);

  const nextFighter = await makeBrute(attacker.id);

  assert.equal((await toggle(war, user, nextFighter, 2)).code, 409);
  assert.equal(await processClanWarFight(db, war.id, today, {}), false);
  assert.equal(await db.fight.count({
    where: {
      clanWarId: war.id,
      date: today,
    },
  }), 1);
});

test('a roster edit during simulation is honored before the fight commits', {
  skip,
  timeout: 10000,
}, async () => {
  const {
    war, user, attacker, defender,
  } = await makeWar();

  const [first, second] = await Promise.all([makeBrute(attacker.id), makeBrute(attacker.id)]);

  await makeBrute(defender.id);
  await makeRoster(war, [first]);
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();

  simulate.mock.mockImplementationOnce(async ({ team1 }) => {
    started.resolve();
    await resume.promise;

    return {
      data: {
        ...fightData,
        winnerId: team1.brutes[0].id,
      },
    };
  });

  const round = processClanWarFight(db, war.id, today, {});

  try {
    await Promise.race([started.promise, round]);
    assert.equal((await toggle(war, user, first, 1, 'false')).code, 200);
    assert.equal((await toggle(war, user, second)).code, 200);
  } finally {
    resume.resolve();
  }

  assert.equal(await round, true);
  const savedFight = await db.fight.findFirstOrThrow({ where: { clanWarId: war.id } });

  assert.equal(savedFight.winnerId, second.id);
  assert.equal(await db.fight.count({ where: { clanWarId: war.id } }), 1);
});

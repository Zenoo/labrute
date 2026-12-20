import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
import {
  ExpectedError, getXPNeeded, GLOBAL_TOURNAMENT_START_HOUR, LimitError,
} from '@labrute/core';
import { TournamentType } from '@labrute/prisma';
import i18next from 'i18next';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: {},
    LOGGER: {},
    DISCORD: () => ({ sendError() {} }),
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async (_prisma, req) => req.user },
});
mock.module('../lib/utils/ServerState.js', {
  namedExports: {
    ServerState: {
      getModifiers: async () => ({}),
      getCurrentEvent: async () => null,
    },
  },
});
mock.module('../lib/utils/brute/getOpponents.js', {
  namedExports: { getOpponents: async () => [] },
});
mock.module('../lib/utils/stats/updateStats.js', {
  namedExports: { increaseStats() {} },
});
const simulate = mock.fn();

mock.module('../lib/utils/fight/generateFight.js', {
  namedExports: { generateFightWithRetry: simulate },
});

const { Fights } = await import('../lib/controllers/Fights.js');
const { Clans } = await import('../lib/controllers/Clans.js');
const { Tournaments } = await import('../lib/controllers/Tournaments.js');
const { claimFriendlyFight } = await import('../lib/utils/fight/claimFriendlyFight.js');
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

const createUser = () => db.user.create({
  data: {
    id: randomUUID(),
    name: 'Fight participant',
  },
});

const createBrute = (user, fields = {}) => db.brute.create({
  data: {
    name: randomUUID().slice(0, 12),
    gender: 'male',
    userId: user.id,
    lastFight: new Date(),
    fightsLeft: 1,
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

const fightData = (brute, opponent) => ({
  brute1: { connect: { id: brute.id } },
  ...(opponent ? { brute2: { connect: { id: opponent.id } } } : {}),
  winnerId: brute.id,
  winner: brute.name,
  loser: opponent?.name ?? 'GoldClaw',
  steps: '[]',
  fighters: '[]',
});

for (const type of [TournamentType.GLOBAL, TournamentType.UNLIMITED_GLOBAL]) {
  test(`${type} round listings and replays agree on UTC visibility`, { skip: !enabled }, async (t) => {
    const user = await createUser();
    const brute = await createBrute(user);
    const opponent = await createBrute(await createUser());
    const date = '2026-12-15';
    const midnight = new Date(`${date}T00:00:00.000Z`);

    const tournament = await db.tournament.create({
      data: {
        type,
        date: midnight,
        rounds: 2,
        participants: { connect: [{ id: brute.id }, { id: opponent.id }] },
      },
    });

    const fights = await Promise.all([1, 2].map((tournamentStep) => db.fight.create({
      data: {
        ...fightData(brute, opponent),
        tournament: { connect: { id: tournament.id } },
        tournamentStep,
        favoritedBy: { connect: { id: user.id } },
      },
    })));

    const hourMs = 60 * 60 * 1000;
    const roundStart = midnight.getTime() + GLOBAL_TOURNAMENT_START_HOUR * hourMs;

    const cases = [
      [midnight.getTime() - 1, 0],
      [roundStart - 1, 0],
      [roundStart, 1],
      [roundStart + hourMs, 2],
      [midnight.getTime() + 24 * hourMs, 2],
    ];

    t.mock.timers.enable({
      apis: ['Date'],
      now: cases[0][0],
    });

    for (const [time, visibleRounds] of cases) {
      t.mock.timers.setTime(time);

      const listing = await invoke(Tournaments.getGlobal(db), {
        params: {
          name: brute.name,
          date,
        },
      });

      assert.equal(listing.statusCode, 200);

      const {
        tournament: listedTournament, lastRounds, done,
      } = listing.body;

      const expectedRounds = [1, 2].slice(0, visibleRounds);
      const fightRounds = listedTournament.fights.map(({ tournamentStep }) => tournamentStep);

      assert.equal(done, visibleRounds === 2);
      assert.deepEqual(fightRounds, expectedRounds);
      assert.deepEqual(lastRounds.map(({ tournamentStep }) => tournamentStep), expectedRounds);

      for (const fight of fights) {
        const replay = await invoke(Fights.get(db), { params: { id: fight.id } });

        if (fight.tournamentStep <= visibleRounds) {
          assert.equal(replay.statusCode, 200);
          assert.deepEqual(replay.body, {
            ...fight,
            favoritedBy: [{ id: user.id }],
          });
        } else {
          assert.equal(replay.statusCode, 409);
          assert.equal(replay.body, 'Fight unavailable for now');
        }
      }
    }
  });
}

test('daily tournament replays remain available regardless of the global round clock', {
  skip: !enabled,
}, async () => {
  const tournament = await db.tournament.create({
    data: {
      type: TournamentType.DAILY,
      date: new Date(),
      rounds: 6,
    },
  });

  const brute = await createBrute(await createUser());
  const opponent = await createBrute(await createUser());

  const fight = await db.fight.create({
    data: {
      ...fightData(brute, opponent),
      tournament: { connect: { id: tournament.id } },
      tournamentStep: 63,
    },
  });

  const replay = await invoke(Fights.get(db), { params: { id: fight.id } });

  assert.equal(replay.statusCode, 200);
  assert.equal(replay.body.id, fight.id);
});

test('friendly fight allowances reset lazily per brute on the next UTC day', {
  skip: !enabled,
}, async () => {
  const user = await createUser();
  const brute = await createBrute(user);
  const secondBrute = await createBrute(user);

  await db.$transaction(async (tx) => {
    await claimFriendlyFight(tx, brute.id, user);
    await tx.$executeRaw`
      UPDATE "Brute" SET "friendlyFightsLeft" = 0 WHERE id = ${brute.id}::uuid
    `;
    await assert.rejects(claimFriendlyFight(tx, brute.id, user), LimitError);
    await claimFriendlyFight(tx, secondBrute.id, user);

    await tx.$executeRaw`
      UPDATE "Brute"
      SET "lastFriendlyFight" = "lastFriendlyFight" - 1
      WHERE id = ${brute.id}::uuid
    `;
    await claimFriendlyFight(tx, brute.id, user);
    await claimFriendlyFight(tx, brute.id, user);

    const [quota] = await tx.$queryRaw`
      SELECT "friendlyFightsLeft",
        "lastFriendlyFight" = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date AS "currentDay"
      FROM "Brute"
      WHERE id = ${brute.id}::uuid
    `;

    assert.deepEqual(quota, {
      friendlyFightsLeft: 98,
      currentDay: true,
    });
  });
});

test('friendly fights enforce the quota before simulation and keep both logs and the replay', {
  skip: !enabled,
}, async () => {
  const user = await createUser();
  const brute = await createBrute(user);
  const secondBrute = await createBrute(user);
  const opponent = await createBrute(await createUser());
  let simulations = 0;

  simulate.mock.mockImplementation(async ({ team1, achievements }) => {
    assert.equal(achievements, false);
    simulations++;

    return { data: fightData(team1.brutes[0], opponent) };
  });

  const challenge = (fighter) => (
    invoke(Fights.create(db), {
      user,
      body: {
        brute1: fighter.name,
        brute2: opponent.name,
      },
    })
  );

  const firstResults = await Promise.all([brute, brute, brute, brute].map(challenge));

  assert.deepEqual(firstResults.map(({ statusCode }) => statusCode), [200, 200, 200, 200]);
  await db.$executeRaw`
    UPDATE "Brute" SET "friendlyFightsLeft" = 1 WHERE id = ${brute.id}::uuid
  `;

  const lastResults = await Promise.all([brute, secondBrute, brute, brute].map(challenge));

  assert.deepEqual(lastResults.map(({ statusCode }) => statusCode).sort(), [200, 200, 409, 409]);
  assert.equal(lastResults[1].statusCode, 200);
  assert.equal(simulations, 6);

  const saved = [...firstResults, ...lastResults].filter(({ statusCode }) => statusCode === 200);

  for (const { body } of saved) {
    const replay = await invoke(Fights.get(db), { params: { id: body.id } });

    assert.equal(replay.statusCode, 200);
    assert.equal(replay.body.brute2Id, opponent.id);
    assert.equal(body.xpWon, 0);
    assert.equal(body.fightsLeft, 1);

    const logs = await db.log.findMany({
      where: { fightId: body.id },
      select: { currentBruteId: true },
    });

    assert.deepEqual(new Set(logs.map(({ currentBruteId }) => currentBruteId)), new Set([
      replay.body.brute1Id, opponent.id,
    ]));
  }
});

test('arena rollback restores the credit and all writes when achievement persistence fails', {
  skip: !enabled,
}, async () => {
  const user = await createUser();
  const opponent = await createBrute(await createUser());
  const brute = await createBrute(user, { opponents: { connect: { id: opponent.id } } });

  const request = {
    user,
    body: {
      brute1: brute.name,
      brute2: opponent.name,
    },
  };

  const result = {
    data: fightData(brute, opponent),
    deferredAchievements: {
      [brute.id]: {
        userId: user.id,
        achievements: { wins: 1 },
      },
    },
  };

  simulate.mock.mockImplementation(async ({ achievements, prisma }) => {
    assert.equal(achievements, 'deferred');
    assert.ok(prisma.$transaction, 'arena simulation runs outside the persistence transaction');

    return result;
  });

  const failingDb = db.$extends({
    query: {
      $executeRaw() {
        throw new Error('test achievement write failure');
      },
    },
  });

  const failed = await invoke(Fights.create(failingDb), request);

  assert.equal(failed.statusCode, 500);
  assert.equal(failed.body, 'Internal Server Error');
  const unchanged = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.equal(unchanged.fightsLeft, 1);
  assert.equal(unchanged.xp, 0);
  assert.equal(unchanged.victories, 0);
  assert.equal(await db.fight.count({ where: { brute1Id: brute.id } }), 0);
  assert.equal(await db.log.count({ where: { currentBruteId: brute.id } }), 0);

  const succeeded = await invoke(Fights.create(db), request);
  const updated = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.equal(succeeded.statusCode, 200);
  assert.equal(succeeded.body.fightsLeft, 0);
  assert.equal(updated.fightsLeft, 0);
  assert.equal(updated.xp, 2);
  assert.equal(updated.victories, 1);
  assert.equal(await db.fight.count({ where: { brute1Id: brute.id } }), 1);
  assert.equal(await db.log.count({ where: { fightId: succeeded.body.id } }), 2);
  assert.equal(await db.achievement.count({
    where: {
      bruteId: brute.id,
      name: 'wins',
    },
  }), 1);
});

test('a concurrent arena result rechecks the level-up gate before writing', {
  skip: !enabled,
  timeout: 10000,
}, async () => {
  const user = await createUser();
  const opponent = await createBrute(await createUser());

  const brute = await createBrute(user, {
    fightsLeft: 2,
    level: 1,
    xp: getXPNeeded(2) - 1,
    opponents: { connect: { id: opponent.id } },
  });

  const request = {
    user,
    body: {
      brute1: brute.name,
      brute2: opponent.name,
    },
  };

  let arrived = 0;
  const bothSimulated = Promise.withResolvers();

  simulate.mock.mockImplementation(async () => {
    arrived += 1;

    if (arrived === 2) {
      bothSimulated.resolve();
    }

    await bothSimulated.promise;

    return { data: fightData(brute, opponent) };
  });

  const responses = await Promise.all([
    invoke(Fights.create(db), request),
    invoke(Fights.create(db), request),
  ]);

  const updated = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  assert.equal(responses.find(({ statusCode }) => statusCode === 409).body, 'cantFightBeforeLevelingUp');
  assert.equal(updated.fightsLeft, 1);
  assert.equal(updated.xp, brute.xp + 2);
  assert.equal(await db.fight.count({ where: { brute1Id: brute.id } }), 1);
});

test('concurrent boss fights simulate against the latest committed health', {
  skip: !enabled,
}, async () => {
  const clan = await db.clan.create({ data: { name: randomUUID() } });
  const users = await Promise.all([createUser(), createUser()]);
  const brutes = await Promise.all(users.map((user) => createBrute(user, { clanId: clan.id })));
  const startingHealth = [];
  let damage;

  simulate.mock.mockImplementation(async ({ team1, team2 }) => {
    const [boss] = team2.bosses;

    startingHealth.push(boss.startHP);
    damage = boss.count;

    return {
      data: fightData(team1.brutes[0]),
      boss: {
        defeated: false,
        damage,
      },
    };
  });

  const responses = await Promise.all(brutes.map((brute, index) => invoke(Clans.challengeBoss(db), {
    user: users[index],
    params: {
      brute: brute.name,
      id: clan.id,
    },
  })));

  const updated = await db.clan.findUniqueOrThrow({ where: { id: clan.id } });

  assert.deepEqual(responses.map(({ statusCode }) => statusCode), [200, 200]);
  assert.equal(startingHealth[0] - startingHealth[1], 1);
  assert.equal(updated.damageOnBoss, damage * 2);
});

test('boss simulation and reward failures roll back the debit, damage, fight and rewards', {
  skip: !enabled,
}, async () => {
  const user = await createUser();

  const clan = await db.clan.create({
    data: {
      name: randomUUID(),
      damageOnBoss: 10,
    },
  });

  const brute = await createBrute(user, { clanId: clan.id });

  const request = {
    user,
    params: {
      brute: brute.name,
      id: clan.id,
    },
  };

  simulate.mock.mockImplementation(async () => {
    throw new ExpectedError('test simulation failure');
  });
  const missingFight = await invoke(Clans.challengeBoss(db), request);

  assert.equal(missingFight.body, 'test simulation failure');
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: brute.id } })).fightsLeft, 1);

  simulate.mock.mockImplementation(async ({ prisma }) => {
    assert.equal(prisma.$transaction, undefined, 'boss simulation reads locked clan state');

    return {
      data: fightData(brute),
      boss: {
        defeated: true,
        damage: 100,
      },
    };
  });

  const failingDb = db.$extends({
    query: {
      userLog: {
        createMany() {
          throw new Error('test boss gold log failure');
        },
      },
    },
  });

  const failed = await invoke(Clans.challengeBoss(failingDb), request);

  assert.equal(failed.body, 'Internal Server Error');
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: brute.id } })).fightsLeft, 1);
  assert.equal((await db.clan.findUniqueOrThrow({ where: { id: clan.id } })).damageOnBoss, 10);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).gold, 0);
  assert.equal(await db.inventoryItem.count({
    where: {
      bruteId: brute.id,
      type: 'bossTicket',
    },
  }), 0);
  assert.equal(await db.fight.count({ where: { brute1Id: brute.id } }), 0);
  assert.equal(await db.log.count({ where: { currentBruteId: brute.id } }), 0);

  const succeeded = await invoke(Clans.challengeBoss(db), request);

  assert.equal(succeeded.statusCode, 200);
  assert.ok(succeeded.body.gold > 0);
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: brute.id } })).fightsLeft, 0);
  assert.equal((await db.clan.findUniqueOrThrow({ where: { id: clan.id } })).damageOnBoss, 0);
  const rewardedUser = await db.user.findUniqueOrThrow({ where: { id: user.id } });

  assert.equal(rewardedUser.gold, succeeded.body.gold);
  assert.equal(await db.inventoryItem.count({
    where: {
      bruteId: brute.id,
      type: 'bossTicket',
    },
  }), 1);
  assert.equal(await db.fight.count({ where: { brute1Id: brute.id } }), 1);
  assert.equal(await db.userLog.count({
    where: {
      userId: user.id,
      type: 'GOLD_WIN',
    },
  }), 1);
});

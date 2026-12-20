import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
import { ForbiddenError } from '@labrute/core';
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
  namedExports: {
    auth: async (_db, { user }, options) => {
      assert.deepEqual(options, { admin: true });

      if (!user?.admin) {
        throw new ForbiddenError('Admin required');
      }

      return user;
    },
  },
});

const { Brutes } = await import('../lib/controllers/Brutes.js');
const { Clans } = await import('../lib/controllers/Clans.js');
const { Users } = await import('../lib/controllers/Users.js');
const skip = !process.env.OBSERVATION_TEST_DATABASE_URL;
let fixture;
let db;

let admin = {
  id: randomUUID(),
  admin: true,
};

const createUser = (name, isAdmin = false) => db.user.create({
  data: {
    id: randomUUID(),
    name,
    admin: isAdmin,
  },
});

before(async () => {
  await i18next.init({
    lng: 'en',
    resources: { en: { translation: {} } },
  });

  if (!skip) {
    fixture = await createSecurityDatabase();
    db = fixture.prisma;
    admin = await createUser('Admin', true);
  }
});
after(async () => fixture?.close());

const invoke = async (handler, params, body, user = admin) => {
  const res = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;

      return this;
    },
    send() {},
  };

  await handler({
    user,
    params,
    body,
  }, res);

  return res.statusCode;
};

test('admin writes reject unexpected fields and invalid value types before any writes', async () => {
  const id = randomUUID();

  assert.equal(await invoke(Users.adminUpdate({}), { id }, {
    user: { moderator: true },
    achievements: [],
  }), 400);
  assert.equal(await invoke(Users.adminUpdate({}), { id }, {
    user: { gold: 1 },
    achievements: [{ name: 'wins' }],
  }), 400);
  assert.equal(await invoke(Clans.adminUpdate({}), { id }, { masterId: id }), 400);
  assert.equal(await invoke(Clans.adminUpdate({}), { id }, { deletedAt: null }), 400);
  assert.equal(await invoke(Brutes.adminUpdate({}), { name: id }, { owner: id }), 400);
  assert.equal(await invoke(Brutes.adminUpdate({}), { name: id }, { clanId: 'invalid' }), 400);
  assert.equal(await invoke(Brutes.removeBannedWord({}), {}, { id: [id] }), 400);
  assert.equal(await invoke(Users.adminUpdateRoles({}), { id }, { moderator: true }), 400);
  assert.equal(await invoke(Users.adminUpdateRoles({}), { id }, {
    admin: false,
    moderator: true,
  }, { admin: false }), 403);
});

test('account settings and achievements save through the admin editor', { skip }, async () => {
  const { id } = await createUser('Player');

  assert.equal(await invoke(Users.adminUpdate(db), { id }, {
    user: { gold: 123 },
    achievements: [{
      name: 'wins',
      count: 2,
    }],
  }), 200);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id } })).gold, 123);
  assert.equal((await db.achievement.findFirstOrThrow({ where: { userId: id } })).count, 2);
});

test('role changes are audited once and recheck the acting administrator', { skip }, async () => {
  const target = await createUser('Role target');
  const inactiveAdmin = await createUser('Former admin');
  const params = { id: target.id };

  const roles = {
    admin: false,
    moderator: true,
  };

  assert.equal(await invoke(Users.adminUpdateRoles(db), params, roles, {
    ...inactiveAdmin,
    admin: true,
  }), 403);
  assert.equal(await invoke(Users.adminUpdateRoles(db), params, roles), 200);
  assert.equal(await invoke(Users.adminUpdateRoles(db), params, roles), 200);
  assert.equal((await db.user.findUniqueOrThrow({ where: params })).moderator, true);

  const actions = await db.securityAction.findMany({ where: { subjectId: target.id } });

  assert.equal(actions.length, 1);
  assert.equal(actions[0].action, 'role_change');
  assert.equal(actions[0].actorId, admin.id);
  assert.equal(actions[0].userId, target.id);
  assert.match(actions[0].reason, /Moderator: false to true/);
});

test('a failed audit write rolls back the role change', { skip }, async () => {
  const { id } = await createUser('Rollback target');

  const failing = db.$extends({
    query: {
      securityAction: {
        create() {
          throw new Error('Audit write failed');
        },
      },
    },
  });

  assert.equal(await invoke(Users.adminUpdateRoles(failing), { id }, {
    admin: false,
    moderator: true,
  }), 500);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id } })).moderator, false);
  assert.equal(await db.securityAction.count({ where: { subjectId: id } }), 0);
});

test('clan settings, member ownership transfers, and brute list and date edits persist', { skip }, async () => {
  const clan = await db.clan.create({ data: { name: 'Clan' } });

  const brute = await db.brute.create({
    data: {
      name: 'Example',
      gender: 'male',
      clanId: clan.id,
    },
  });

  const lastFight = new Date('2026-12-01T00:00:00.000Z');

  assert.equal(await invoke(Clans.adminUpdate(db), { id: clan.id }, { limit: 15 }), 200);
  assert.equal(await invoke(Clans.transferOwnership(db), {
    id: clan.id,
    brute: brute.id,
  }), 200);

  const savedClan = await db.clan.findUniqueOrThrow({ where: { id: clan.id } });

  assert.equal(savedClan.limit, 15);
  assert.equal(savedClan.masterId, brute.id);
  assert.equal(await db.securityAction.count({
    where: {
      subjectId: clan.id,
      actorId: admin.id,
      action: 'ownership_transfer',
    },
  }), 1);

  assert.equal(await invoke(Brutes.adminUpdate(db), { name: brute.id }, {
    destinyPath: ['LEFT'],
    lastFight: lastFight.toISOString(),
    userId: admin.id,
  }), 200);
  assert.equal(await invoke(Brutes.adminUpdate(db), { name: 'EXAMPLE' }, { level: 2 }), 200);

  const savedBrute = await db.brute.findUniqueOrThrow({ where: { id: brute.id } });

  assert.deepEqual(savedBrute.destinyPath, ['LEFT']);
  assert.deepEqual(savedBrute.lastFight, lastFight);
  assert.equal(savedBrute.userId, admin.id);
  assert.equal(savedBrute.level, 2);
});

test('banned-word removal only deletes the identified row and permits retry', { skip }, async () => {
  const kept = await db.bannedWord.create({ data: { word: 'first' } });
  const { id } = await db.bannedWord.create({ data: { word: 'second' } });

  assert.equal(await invoke(Brutes.removeBannedWord(db), {}, { id }), 200);
  assert.equal(await invoke(Brutes.removeBannedWord(db), {}, { id }), 200);
  assert.equal(await db.bannedWord.findUnique({ where: { id } }), null);
  assert.ok(await db.bannedWord.findUnique({ where: { id: kept.id } }));
});

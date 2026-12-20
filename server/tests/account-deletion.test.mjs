import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  after, before, mock, test,
} from 'node:test';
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
  namedExports: { auth: async (_db, { user }) => user },
});

const { Users } = await import('../lib/controllers/Users.js');
const { issueSession } = await import('../lib/utils/session.js');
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

const createUser = (admin = false) => db.user.create({
  data: {
    id: randomUUID(),
    name: 'Account',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    admin,
  },
});

const signIn = async (user, browserId = randomUUID()) => {
  const cookies = {};

  await issueSession(db, { cookies }, {
    cookie(name, value) {
      cookies[name] = value;
    },
  }, user.id, browserId);

  return {
    user,
    cookies,
    signedCookies: { browserId },
  };
};

const removeAccount = async (prisma, request, body) => {
  const response = {
    statusCode: 200,
    clearCookie() {
      this.sessionCleared = true;
    },
    status(code) {
      this.statusCode = code;

      return this;
    },
    send() {},
  };

  await Users.deleteAccount(prisma)({
    ...request,
    body,
  }, response);

  return response;
};

const hasSession = async (id) => {
  const [row] = await db.$queryRaw`
    SELECT "sessionTokenHash" IS NOT NULL AS "active" FROM "User" WHERE id = ${id}::uuid
  `;

  return row.active;
};

test('self-deletion requires the current browser-bound recent OAuth session', { skip }, async () => {
  const user = await createUser();
  const old = await signIn(user);

  await db.$executeRaw`
    UPDATE "User" SET "sessionExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '6 days'
    WHERE id = ${user.id}::uuid
  `;

  assert.equal((await removeAccount(db, old)).statusCode, 428);
  assert.ok(await hasSession(user.id));

  const recent = await signIn(user, old.signedCookies.browserId);

  assert.equal((await removeAccount(db, old)).statusCode, 428);
  assert.equal((await removeAccount(db, {
    ...recent,
    signedCookies: { browserId: randomUUID() },
  })).statusCode, 428);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).bannedAt, null);

  const deleted = await removeAccount(db, recent);

  assert.equal(deleted.statusCode, 200);
  assert.ok(deleted.sessionCleared);
  assert.equal(await hasSession(user.id), false);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).banReason, 'account_deleted');
  assert.equal(await db.userLog.count({
    where: {
      userId: user.id,
      type: 'DELETED',
    },
  }), 1);
});

test('admin deletion checks the acting session and rolls back all writes on a late failure', { skip }, async () => {
  const admin = await createUser(true);
  const target = await createUser();
  const remainingUser = await createUser();
  const adminRequest = await signIn(admin);
  const targetRequest = await signIn(target);

  const clan = await db.clan.create({
    data: {
      name: 'Deletion test',
      points: 100,
    },
  });

  const master = await db.brute.create({
    data: {
      name: randomUUID().slice(0, 12),
      gender: 'male',
      level: 10,
      userId: target.id,
      clanId: clan.id,
    },
  });

  const remaining = await db.brute.create({
    data: {
      name: randomUUID().slice(0, 12),
      gender: 'male',
      userId: remainingUser.id,
      clanId: clan.id,
    },
  });

  await db.clan.update({
    where: { id: clan.id },
    data: { masterId: master.id },
  });

  const params = { id: target.id };

  assert.equal((await removeAccount(db, targetRequest, params)).statusCode, 403);
  assert.equal((await removeAccount(db, adminRequest, { id: '' })).statusCode, 400);

  await db.$executeRaw`
    UPDATE "User" SET "sessionExpiresAt" = CURRENT_TIMESTAMP + INTERVAL '6 days'
    WHERE id = ${admin.id}::uuid
  `;

  assert.equal((await removeAccount(db, adminRequest, params)).statusCode, 428);

  const recentAdmin = await signIn(admin, adminRequest.signedCookies.browserId);

  const failingDb = db.$extends({
    query: {
      userLog: {
        create() {
          throw new Error('Deletion log failed');
        },
      },
    },
  });

  assert.equal((await removeAccount(failingDb, recentAdmin, params)).statusCode, 500);
  assert.equal((await db.user.findUniqueOrThrow({ where: params })).bannedAt, null);
  assert.equal((await db.brute.findUniqueOrThrow({ where: { id: master.id } })).deletedAt, null);
  assert.equal((await db.clan.findUniqueOrThrow({ where: { id: clan.id } })).masterId, master.id);
  assert.equal((await db.clan.findUniqueOrThrow({ where: { id: clan.id } })).points, 100);
  assert.ok(await hasSession(target.id));

  const result = await removeAccount(db, recentAdmin, params);

  assert.equal(result.statusCode, 200);
  assert.equal(result.sessionCleared, undefined);
  assert.ok(await hasSession(admin.id));
  assert.equal(await hasSession(target.id), false);
  assert.equal((await db.user.findUniqueOrThrow({ where: params })).banReason, 'account_deleted');
  assert.ok((await db.brute.findUniqueOrThrow({ where: { id: master.id } })).deletedAt);
  const updatedClan = await db.clan.findUniqueOrThrow({ where: { id: clan.id } });

  assert.equal(updatedClan.masterId, remaining.id);
  assert.ok(updatedClan.points < clan.points);
  assert.equal((await removeAccount(db, recentAdmin, params)).statusCode, 200);
  assert.equal(await db.userLog.count({
    where: {
      userId: target.id,
      type: 'DELETED',
    },
  }), 1);
});

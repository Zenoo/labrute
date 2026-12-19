import assert from 'node:assert/strict';
import {
  after, before, mock, test,
} from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import i18next from 'i18next';
import { Prisma, PrismaClient } from '@labrute/prisma';
import { AuthType } from '@eternaltwin/core/auth/auth-type';
import {
  CSRF_HEADER, formatAppealCode, getPredictableHeaders,
} from '@labrute/core';
import { applySecurityTestSchema } from './helpers/securityDatabase.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const browserId = '22222222-2222-4222-8222-222222222222';
const fingerprint = `v2:${'a'.repeat(32)}:none`;
const fpAesSecret = 'a'.repeat(32);
let fingerprintBanned = false;
let browserBanned = false;
const bans = [];
let exchanges = 0;
let identityError;
const checkedIps = [];
const accessToken = '44444444-4444-4444-8444-444444444444';
const info = mock.fn();
const accountCreatedLog = `User account created {"id":"${id}","name":"Test"}`;

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: { config: { fpAesSecret } },
    LOGGER: {
      log() {},
      info,
      error() {},
    },
    DISCORD: () => ({
      logObject: async () => {},
      sendError() {},
    }),
  },
});
mock.module('@eternaltwin/oauth-client-http/rfc-oauth-client', {
  namedExports: {
    RfcOauthClient: class {
      getAuthorizationUri(_scope, state) {
        return `https://example.test/oauth/authorize?state=${state}`;
      }

      async getAccessToken() {
        exchanges++;

        return { accessToken };
      }
    },
    GetAccessTokenError: class extends Error {},
  },
});
mock.module('@eternaltwin/client-node', {
  namedExports: {
    EternaltwinNodeClient: class {
      async getAuthSelf() {
        if (identityError) {
          throw identityError;
        }

        return {
          type: AuthType.AccessToken,
          user: {
            id,
            displayName: { current: { value: 'Test' } },
          },
        };
      }
    },
  },
});
mock.module('../lib/utils/ServerState.js', {
  namedExports: {
    ServerState: {
      isIpBanned: async (_prisma, ip) => {
        checkedIps.push(ip);

        return false;
      },
      isFingerprintBanned: async () => fingerprintBanned,
      isBrowserBanned: async () => false,
      getModifiers: async () => ({}),
      getCurrentEvent: async () => null,
    },
  },
});
mock.module('../lib/utils/createUserLog.js', {
  namedExports: {
    createUserLog() {},
    createManyUserLogs() {},
  },
});
mock.module('../lib/utils/user/banUser.js', {
  namedExports: {
    banUser: async () => {
      bans.push(true);
    },
    banUserInTransaction: async () => {
      bans.push(true);

      return true;
    },
  },
});
const { OAuth } = await import('../lib/controllers/OAuth.js');
const { Users } = await import('../lib/controllers/Users.js');
const { findUserForAuthentication } = await import('../lib/utils/identifierSanctions.js');
const { issueFingerprintEvent } = await import('../lib/utils/fingerprintEvent.js');

const startLogin = (controller, cookies = {}) => {
  const res = {
    set(name, value) {
      assert.equal(name, 'Cache-Control');
      assert.equal(value, 'no-store');
    },
    cookie(name, value, options) {
      this.browserCookie = {
        name,
        value,
        options,
      };
    },
    send({ url }) {
      this.state = new URL(url).searchParams.get('state');
    },
  };

  controller.redirect({ cookies }, res);

  return res;
};

const response = () => ({
  header() {},
  cookie(name, value, options) {
    this.sessionCookie = {
      name,
      value,
      options,
    };
  },
  status(code) {
    this.statusCode = code;

    return this;
  },
  send(body) {
    this.body = body;
  },
});

const run = async ({
  bannedAt = null, validHeaders = true, mismatchedEvent = false, expired = false,
  newFingerprint = false, newAccount = false, database, headers = {}, remoteAddress = '192.0.2.1',
  invalidState, replay = false, secondAttempt = false,
} = {}) => {
  const observations = [];
  const writes = [];
  let session;
  const previousExchanges = exchanges;
  let securityReads = 0;
  let accountReads = 0;

  const user = {
    id,
    bannedAt,
    fingerprints: newFingerprint ? [] : [fingerprint],
    lang: 'en',
  };

  const prisma = database ?? {
    user: {
      create: async ({ data }) => {
        if (bannedAt) {
          throw new Prisma.PrismaClientKnownRequestError('Conflict', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }

        writes.push('create');
        assert.deepEqual(data.fingerprints, [fingerprint]);

        return {
          ...user,
          ...data,
        };
      },
      update: async (args) => {
        assert.equal(args.where.bannedAt, null);

        if (bannedAt || newAccount) {
          throw new Prisma.PrismaClientKnownRequestError('Rejected conditional update', {
            code: 'P2025',
            clientVersion: 'test',
          });
        }

        writes.push('update');

        return {
          ...user,
          ...args.data,
        };
      },
      findUnique: async () => {
        accountReads++;

        return user;
      },
    },
    $queryRaw: async () => {
      securityReads++;

      return [{
        browserRestricted: browserBanned,
        fingerprintRestricted: fingerprintBanned,
      }];
    },
    $executeRaw: async (strings, ...args) => {
      if (strings[0].includes('UPDATE "User"')) {
        writes.push('register');
      } else {
        observations.push([strings, ...args]);
      }

      return 1;
    },
    $transaction: (callback) => callback({
      $queryRaw: async () => [{ id }],
      $executeRaw: async (_query, tokenHash, sessionBrowserId, expiresAt) => {
        session = {
          tokenHash,
          browserId: sessionBrowserId,
          expiresAt,
        };
      },
    }),
  };

  const controller = new OAuth({
    eternaltwin: {
      url: 'https://example.test/',
      clientRef: 'test',
      secret: 'test',
    },
    selfUrl: new URL('https://example.test/'),
  }, prisma);

  const eventId = issueFingerprintEvent(
    fingerprint, browserId, 'full-payload', Date.now() - (expired ? 16 * 60000 : 0),
  );

  const expiredIssuedAt = Date.now() - 16 * 60000;

  const expiredClock = invalidState === 'expired'
    ? mock.method(Date, 'now', () => expiredIssuedAt) : undefined;

  let login;

  try {
    login = startLogin(controller);
  } finally {
    expiredClock?.mock.restore();
  }

  const cookies = { [login.browserCookie.name]: login.browserCookie.value };
  const laterLogin = secondAttempt ? startLogin(controller, cookies) : undefined;

  const req = {
    body: {
      code: 'test-code',
      eventId,
      state: invalidState === 'missing' ? undefined : login.state,
    },
    cookies: invalidState === 'wrong-browser'
      ? { [login.browserCookie.name]: 'z'.repeat(43) } : cookies,
    headers: validHeaders ? {
      [CSRF_HEADER]: 'csrf',
      ...getPredictableHeaders('csrf'),
      ...headers,
    } : {},
    security: {
      fingerprint: mismatchedEvent ? 'b'.repeat(32) + '0000' : fingerprint,
      browserId,
      validHeaders,
    },
    signedCookies: { browserId },
    socket: { remoteAddress },
  };

  const res = response();
  const replayResponse = response();

  if (replay) {
    await Promise.all([
      controller.token(req, res),
      controller.token(req, replayResponse),
    ]);
  } else {
    await controller.token(req, res);
  }

  return {
    observations,
    res,
    writes,
    securityReads,
    accountReads,
    session,
    login,
    laterLogin,
    replayResponse,
    exchanges: exchanges - previousExchanges,
  };
};

test('OAuth rejects missing, expired, or differently bound state before the exchange', async () => {
  for (const invalidState of ['missing', 'expired', 'wrong-browser']) {
    const result = await run({ invalidState });

    assert.equal(result.res.statusCode, 403, invalidState);
    assert.equal(result.exchanges, 0, invalidState);
    assert.deepEqual(result.writes, [], invalidState);
    assert.match(result.res.body, /OAuth state/);
  }
});

test('OAuth state is single-use and starting a second tab preserves the first attempt', async () => {
  const result = await run({
    replay: true,
    secondAttempt: true,
  });

  assert.equal(result.exchanges, 1);
  assert.equal(result.res.body.user.id, id);
  assert.equal(result.replayResponse.statusCode, 403);
  assert.match(result.login.state, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(result.login.state, result.laterLogin.state);
  assert.deepEqual(result.login.browserCookie, result.laterLogin.browserCookie);
  assert.equal(result.login.browserCookie.name, '__Host-labrute-oauth');
  assert.notEqual(result.login.state, result.login.browserCookie.value);
  assert.deepEqual(result.login.browserCookie.options, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 15 * 60 * 1000,
  });
});

test('OAuth records one observation after validated login', async () => {
  const previousLogs = info.mock.callCount();

  const {
    observations, res, writes, securityReads, accountReads, session,
  } = await run();

  assert.equal(observations.length, 1);
  assert.equal(res.body.user.id, id);

  const {
    name, value, options,
  } = res.sessionCookie;

  assert.equal(name, '__Host-labrute-session');
  assert.match(value, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(session.tokenHash, createHash('sha256').update(value).digest());
  assert.equal(session.browserId, browserId);
  assert.deepEqual(options, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    expires: session.expiresAt,
  });
  assert.ok(+options.expires - Date.now() > (7 * 24 * 60 * 60 - 10) * 1000);
  assert.ok(!JSON.stringify(res.body).includes(accessToken));
  assert.ok(!JSON.stringify(res.body).includes(value));
  assert.equal(securityReads, 1, 'only the identifier restriction query precedes the update');
  assert.equal(accountReads, 0, 'successful login does not fetch the user separately');
  assert.deepEqual(writes, ['update'], 'known fingerprints do not need a registration write');
  assert.equal(info.mock.callCount(), previousLogs);
});

test('OAuth keeps provider error details out of the browser response', async () => {
  identityError = new Error(`Provider response included ${accessToken}`);

  try {
    const { res, writes } = await run();

    assert.equal(res.statusCode, 500);
    assert.equal(res.body, 'Internal Server Error');
    assert.equal(res.sessionCookie, undefined);
    assert.deepEqual(writes, []);
  } finally {
    identityError = undefined;
  }
});

test('OAuth registers a new fingerprint only after the single security lookup succeeds', async () => {
  const result = await run({ newFingerprint: true });

  assert.equal(result.securityReads, 1);
  assert.deepEqual(result.writes, ['update', 'register']);
  assert.equal(result.observations.length, 1);
});

test('first-time OAuth stores the fingerprint in account creation without a separate registration write', async () => {
  const previousLogs = info.mock.callCount();
  const result = await run({ newAccount: true });

  assert.equal(result.securityReads, 1);
  assert.equal(result.accountReads, 0);
  assert.deepEqual(result.writes, ['create']);
  assert.equal(Object.hasOwn(result.res.body.user, 'fingerprints'), false);
  const logs = info.mock.calls.slice(previousLogs);

  assert.deepEqual(logs.map(({ arguments: args }) => args), [[accountCreatedLog]]);
});

test('OAuth ban checks and observations use the same normalized address', async () => {
  const result = await run({
    headers: { 'x-forwarded-for': '::FFFF:c000:0201,198.51.100.1' },
    remoteAddress: '127.0.0.1',
  });

  assert.equal(result.res.body.user.id, id);
  assert.equal(checkedIps.at(-1), '192.0.2.1');
  assert.equal(result.observations[0][8], '192.0.2.1');
});

test('OAuth cannot record observations for banned users, invalid headers, or mismatched events', async () => {
  for (const options of [
    { bannedAt: new Date() },
    { validHeaders: false },
    { mismatchedEvent: true },
    { expired: true },
  ]) {
    const result = await run(options);

    assert.equal(result.observations.length, 0);
    assert.deepEqual(result.writes, [], 'all receipt/restriction checks precede account mutations');

    if (options.expired || options.mismatchedEvent) {
      assert.equal(result.exchanges, 0);
    }

    assert.equal(result.securityReads, options.bannedAt ? 1 : 0);
  }

  fingerprintBanned = true;

  try {
    assert.equal((await run()).observations.length, 0);
  } finally {
    fingerprintBanned = false;
  }

  browserBanned = true;

  try {
    assert.equal((await run()).observations.length, 0);
    assert.deepEqual(bans, [], 'identifier matches and header failures must not ban accounts');
  } finally {
    browserBanned = false;
  }
});

const databaseUrl = process.env.OBSERVATION_TEST_DATABASE_URL;
const schema = `oauth_test_${randomUUID().replaceAll('-', '')}`;
let admin;
let database;
let databaseQueries = 0;

before(async () => {
  if (!databaseUrl) {
    return;
  }

  const url = new URL(databaseUrl);

  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.ok(['/observation_test', '/labrute_observation_test'].includes(url.pathname));
  admin = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  await admin.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('security-test-extensions', 0))`;
    await tx.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public');
    await tx.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public');
  });
  await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
  url.searchParams.set('schema', schema);
  database = new PrismaClient({
    datasources: { db: { url: url.toString() } },
    log: [{
      level: 'query',
      emit: 'event',
    }],
  });
  database.$on('query', () => {
    databaseQueries++;
  });
  // Exercise the real controller and nested inventory creation against the complete current schema.
  await applySecurityTestSchema(database, url);
});
after(async () => {
  await database?.$disconnect();

  if (admin) {
    await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.$disconnect();
  }
});
const integration = (name, fn) => test(name, { skip: !databaseUrl }, fn);

const reset = () => database.$executeRawUnsafe(`TRUNCATE "User", "BannedBrowser", "BannedFingerprint",
  "KnownFingerprint", "SharedBrowser", "SecurityAction" CASCADE`);

const countSessions = async () => {
  const [row] = await database.$queryRaw`
    SELECT count(*)::int AS sessions FROM "User" WHERE "sessionTokenHash" IS NOT NULL
  `;

  return row.sessions;
};

const trackDatabase = (beforeWrite = async () => {}) => {
  const operations = [];
  const updates = [];

  return {
    operations,
    updates,
    client: {
      $transaction: (...args) => database.$transaction(...args),
      user: {
        create: async (args) => {
          operations.push('create');

          return database.user.create(args);
        },
        update: async (args) => {
          operations.push('update');
          await beforeWrite();
          const start = databaseQueries;
          const result = await database.user.update(args);

          updates.push({
            args,
            queries: databaseQueries - start,
          });

          return result;
        },
        findUnique: async (args) => {
          operations.push('account-read');

          return database.user.findUnique(args);
        },
      },
      $queryRaw: (...args) => {
        operations.push('restriction-read');

        return database.$queryRaw(...args);
      },
      $executeRaw: (...args) => {
        operations.push('identifier-write');

        return database.$executeRaw(...args);
      },
    },
  };
};

integration('real OAuth creates a first-time account, grants five favorites once, and logs in again without an account prefetch', async () => {
  await reset();
  assert.equal(await database.user.count(), 0);
  const tracked = trackDatabase();
  const first = await run({ database: tracked.client });

  assert.equal(first.res.body.user.id, id);
  assert.ok(!Object.keys(first.res.body.user).some((key) => key.startsWith('session')));
  assert.equal(Object.hasOwn(first.res.body.user, 'fingerprints'), false);
  assert.deepEqual(tracked.operations.slice(0, 3), ['restriction-read', 'update', 'create']);
  assert.ok(!tracked.operations.includes('account-read'));
  assert.equal(tracked.operations.filter((op) => op === 'identifier-write').length, 1,
    'new-account fingerprint is part of creation; only the observation needs another write');
  const second = await run({ database: tracked.client });

  assert.equal(second.res.body.user.id, id);
  assert.ok(!tracked.operations.includes('account-read'));
  const inventory = await database.inventoryItem.findMany({ where: { userId: id } });

  assert.equal(inventory.length, 1);
  assert.equal(inventory[0].type, 'favoriteFight');
  assert.equal(inventory[0].count, 5);
  assert.equal(tracked.operations.filter((op) => op === 'create').length, 1);
  const [existingUpdate] = tracked.updates;
  const start = databaseQueries;

  await database.user.update({
    ...existingUpdate.args,
    where: { id },
  });
  assert.equal(existingUpdate.queries, databaseQueries - start,
    'the conditional guard must not add round trips to the existing-account update');
});

integration('OAuth and session restoration return the same allowlisted player data', async () => {
  await reset();

  const followed = await database.brute.create({
    data: {
      name: 'Followed',
      gender: 'male',
    },
  });

  await database.user.create({
    data: {
      id,
      name: 'Test',
      gold: 42,
      moderator: true,
      ips: ['192.0.2.1'],
      browserIds: [browserId],
      fingerprints: [fingerprint],
      banAppealCode: randomUUID(),
      brutes: {
        create: [
          {
            name: 'First',
            gender: 'male',
            createdAt: new Date('2025-01-01'),
          },
          {
            name: 'Favorite',
            gender: 'male',
            favorite: true,
            createdAt: new Date('2025-01-02'),
          },
          {
            name: 'Deleted',
            gender: 'male',
            deletedAt: new Date(),
          },
        ],
      },
      following: { connect: { id: followed.id } },
      notifications: {
        create: [
          { message: 'Unread' },
          {
            message: 'Read',
            read: true,
          },
        ],
      },
    },
  });

  const login = await run({ database });
  const { name: cookieName, value: cookie } = login.res.sessionCookie;
  const restored = response();

  await Users.authenticate(database)({
    body: { eventId: issueFingerprintEvent(fingerprint, browserId, 'full-payload') },
    cookies: { [cookieName]: cookie },
    signedCookies: { browserId },
    security: {
      fingerprint,
      browserId,
      validHeaders: true,
    },
    headers: {},
    socket: { remoteAddress: '192.0.2.1' },
  }, restored);

  assert.deepEqual(restored.body, login.res.body);
  const { user } = restored.body;

  assert.deepEqual(Object.keys(user).sort(), [
    'id', 'name', 'lang', 'admin', 'moderator', 'bruteLimit', 'gold', 'fightSpeed',
    'backgroundMusic', 'dinorpgDone', 'displayVersusPage', 'alwaysDisplayScrubber',
    'displayOpponentDetails', 'transferedBrutesCount', 'termsAccepted',
    'brutes', 'following', 'notifications',
  ].sort());
  assert.equal(user.gold, 42);
  assert.equal(user.moderator, true);
  assert.deepEqual(user.brutes.map(({ name }) => name), ['Favorite', 'First']);
  assert.deepEqual(user.following, [{ id: followed.id }]);
  assert.deepEqual(user.notifications.map(({ message }) => message), ['Unread']);
});

integration('OAuth sessions rotate, expire in the database and are revoked on logout', async () => {
  await reset();

  const credentials = (result) => {
    const { name, value } = result.res.sessionCookie;

    return {
      request: { cookies: { [name]: value } },
      hash: createHash('sha256').update(value).digest(),
    };
  };

  const lookup = (hash, browser = browserId) => findUserForAuthentication(
    database, hash, browser, fingerprint,
  );

  const first = credentials(await run({ database }));

  assert.equal((await lookup(first.hash)).id, id);
  assert.equal(await lookup(first.hash, randomUUID()), null);

  const second = credentials(await run({ database }));

  assert.notDeepEqual(first.hash, second.hash);
  assert.equal(await lookup(first.hash), null);
  assert.equal((await lookup(second.hash)).id, id);
  await database.$executeRaw`
    UPDATE "User" SET "sessionExpiresAt" = CURRENT_TIMESTAMP - interval '1 second'
    WHERE id = ${id}::uuid
  `;
  assert.equal(await lookup(second.hash), null);

  const third = credentials(await run({ database }));

  assert.equal((await lookup(third.hash)).id, id);
  assert.equal(await lookup(second.hash), null);
  assert.equal(await countSessions(), 1);

  const res = {
    clearCookie(name, options) {
      this.cleared = {
        name,
        options,
      };
    },
    send(body) {
      this.body = body;
    },
  };

  const disconnect = Users.disconnect(database);

  await disconnect(third.request, res);
  assert.equal(res.body.message, 'Disconnected');
  assert.equal(res.cleared.name, '__Host-labrute-session');
  assert.equal(res.cleared.options.secure, true);
  assert.equal(await lookup(third.hash), null);
  assert.equal(await countSessions(), 0);
  await disconnect(third.request, res);
  assert.equal(res.body.message, 'Disconnected');
});

integration('real OAuth rejects banned accounts without creating a session or changing their name, fingerprints or inventory', async () => {
  await reset();

  const original = await database.user.create({
    data: {
      id,
      name: 'Original',
      bannedAt: new Date(),
      banReason: 'account_deleted',
      fingerprints: [`v2:${'b'.repeat(32)}:none`],
    },
  });

  const tracked = trackDatabase();
  const result = await run({ database: tracked.client });

  assert.ok(result.res.statusCode >= 400, 'the controller must reject the login');
  assert.deepEqual(await database.user.findUnique({ where: { id } }), original);
  assert.equal(await database.inventoryItem.count(), 0);
  assert.equal(await countSessions(), 0);
  assert.equal(await database.accountObservation.count(), 0);
  assert.equal(tracked.operations.filter((op) => op === 'account-read').length, 1,
    'the ban explanation is fetched only after the conditional write rejects');
});

integration('OAuth rejected writes return the short account reference for Discord appeals', async () => {
  await reset();
  await i18next.init({
    lng: 'en',
    resources: {
      en: {
        translation: {
          bannedAccount: 'Banned: {{reason}}',
          banAppealCode: 'Appeal code: {{code}} on Discord',
        },
      },
    },
  });
  const code = randomUUID();

  await database.user.create({
    data: {
      id,
      name: 'Original',
      bannedAt: new Date(),
      banReason: 'multipleAccounts',
      banAppealCode: code,
    },
  });
  const result = await run({ database: trackDatabase().client });

  assert.equal(result.res.statusCode, 403);
  const banned = await database.user.findUnique({ where: { id } });

  const appealCode = formatAppealCode(id, code, banned.appealReference);

  assert.ok(JSON.stringify(result.res.body).includes(appealCode));
  assert.equal(await database.accountObservation.count(), 0);
});

integration('a ban committed between restriction checking and the account update prevents OAuth account changes', async () => {
  await reset();

  await database.user.create({
    data: {
      id,
      name: 'Original',
    },
  });

  const tracked = trackDatabase(async () => {
    await database.user.update({
      where: { id },
      data: {
        bannedAt: new Date(),
        banReason: 'account_deleted',
      },
    });
  });

  const result = await run({ database: tracked.client });

  assert.ok(result.res.statusCode >= 400, 'the controller must reject the login');
  const row = await database.user.findUnique({ where: { id } });

  assert.equal(row.name, 'Original');
  assert.deepEqual(row.fingerprints, []);
  assert.equal(await database.accountObservation.count(), 0);
});

integration('concurrent first-time OAuth logins create one account and one five-favorite grant', async () => {
  await reset();
  const previousLogs = info.mock.callCount();
  const tracked = trackDatabase();

  const results = await Promise.all([
    run({ database: tracked.client }),
    run({ database: tracked.client }),
  ]);

  for (const result of results) {
    assert.equal(result.res.body.user.id, id);
  }

  assert.equal(await database.user.count(), 1);
  assert.equal(await countSessions(), 1);
  assert.equal(await database.inventoryItem.count(), 1);
  assert.equal((await database.inventoryItem.findFirst()).count, 5);
  assert.ok(!tracked.operations.includes('account-read'));
  const logs = info.mock.calls.slice(previousLogs);

  assert.deepEqual(logs.map(({ arguments: args }) => args), [[accountCreatedLog]]);
});

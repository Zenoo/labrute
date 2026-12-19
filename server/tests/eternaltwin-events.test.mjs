import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mock, test } from 'node:test';
import { BanReason, BruteDeletionReason } from '@labrute/core';
import express from 'express';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', { namedExports: { LOGGER: { log() {} } } });

const { initEternaltwinEvents } = await import('../lib/controllers/EternaltwinEvents.js');

const userId = '8a1c5f0e-2d6b-4b7a-a1f3-6c2e9d0b4e57';

const event = {
  event: 'UserDisabled',
  id: '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a21',
  time: '2026-10-19T14:03:12.481Z',
  user: {
    type: 'User',
    id: userId,
  },
};

const listen = async (t, app) => {
  const server = app.listen(0, '127.0.0.1');

  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');

  return `http://127.0.0.1:${server.address().port}`;
};

const postEvent = async (baseUrl, body, credentials = 'eternaltwin.test:webhook-secret') => {
  const response = await fetch(`${baseUrl}/api/eternaltwin/events`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  await response.text();

  return response.status;
};

test('Eternaltwin webhooks authenticate and sync names and bans using current upstream state', async (t) => {
  let upstreamStatus = 200;
  let upstreamReads = 0;
  let upstreamName = 'Current name';
  let nameWrites = 0;
  let disabledAt = null;
  let failWrite = false;
  const errors = [];
  const actions = [];
  const statusEvents = [];

  const account = {
    name: 'Previous name',
    bannedAt: null,
    banReason: null,
  };

  const upstream = express();

  upstream.get(`/api/v1/users/${userId}`, (_req, res) => {
    upstreamReads++;
    res.status(upstreamStatus).json({
      type: 'User',
      id: userId,
      deleted_at: disabledAt,
      display_name: { current: { value: upstreamName } },
    });
  });

  const app = express();

  const transaction = async (callback) => {
    const previousCount = statusEvents.length;

    try {
      await callback({
        $executeRaw: async () => {},
        user: {
          findUnique: async ({ where }) => (where.id === userId ? {
            ...account,
            brutes: [],
          } : null),
          findFirst: async () => ({
            ...account,
            brutes: [],
          }),
          updateMany: async ({ where, data }) => {
            assert.equal(where.id, userId);
            assert.equal(where.name, account.name);
            nameWrites++;
            account.name = data.name;

            return { count: 1 };
          },
          update: async ({ where, data }) => {
            assert.equal(where.id, userId);

            if (failWrite) {
              throw new Error('Database unavailable');
            }

            Object.assign(account, data);
          },
        },
        userLog: { create: async () => {} },
        securityAction: {
          findFirst: async () => [...statusEvents].sort((a, b) => b.createdAt - a.createdAt)[0],
          createMany: async ({ data }) => {
            if (statusEvents.some((entry) => entry.id === data.id)) {
              return { count: 0 };
            }

            statusEvents.push(data);

            return { count: 1 };
          },
          create: async ({ data }) => actions.push(data.action),
        },
      });
    } catch (error) {
      statusEvents.length = previousCount;
      throw error;
    }
  };

  initEternaltwinEvents(app, {
    config: {
      eternaltwin: {
        url: await listen(t, upstream),
        channel: 'test',
        secret: 'webhook-secret',
      },
    },
    logger: { error: (error) => errors.push(error) },
    prisma: { $transaction: transaction },
  });

  const baseUrl = await listen(t, app);

  const deliver = (body, credentials) => postEvent(baseUrl, body, credentials);

  assert.equal(await deliver(event, 'eternaltwin.wrong:webhook-secret'), 401);
  assert.equal(await deliver(event, 'eternaltwin.test:wrong'), 401);
  assert.equal(await deliver({
    ...event,
    event: 'FutureUserEvent',
  }), 204);
  assert.equal(await deliver({
    ...event,
    time: 'invalid',
  }), 204);
  assert.equal(await deliver({
    ...event,
    user: {
      type: 'User',
      id: event.id,
    },
  }), 204);
  assert.equal(upstreamReads, 0);

  const updatedEvent = {
    ...event,
    event: 'UserUpdated',
  };

  assert.equal(await deliver(updatedEvent), 204);
  assert.equal(await deliver(updatedEvent), 204);
  assert.equal(account.name, 'Current name');
  assert.equal(nameWrites, 1);

  upstreamStatus = 500;
  const nameLookups = upstreamReads;

  const enabledEvent = {
    ...event,
    event: 'UserEnabled',
    id: '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a22',
    time: '2026-10-19T14:04:12.481Z',
  };

  assert.equal(await deliver(enabledEvent), 204);
  assert.equal(await deliver(event), 204);
  assert.equal(account.bannedAt, null);
  assert.deepEqual(actions, []);

  const disabledEvent = {
    ...event,
    id: '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a23',
    time: '2026-10-19T14:05:12.481Z',
  };

  assert.equal(await deliver(disabledEvent), 204);
  assert.equal(await deliver(disabledEvent), 204);
  assert.ok(account.bannedAt instanceof Date);
  assert.equal(account.banReason, BanReason.ETERNALTWIN_DISABLED);

  const reenabledEvent = {
    ...enabledEvent,
    id: '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a24',
    time: '2026-10-19T14:06:12.481Z',
  };

  assert.equal(await deliver(reenabledEvent), 204);
  assert.equal(await deliver(disabledEvent), 204);
  assert.equal(account.bannedAt, null);
  assert.equal(account.banReason, null);
  assert.equal(account.name, 'Current name');
  assert.deepEqual(actions, ['ban', 'unban']);
  assert.equal(upstreamReads, nameLookups);

  const localBan = new Date();

  account.bannedAt = localBan;
  account.banReason = 'unwelcomeBehavior';
  upstreamStatus = 200;
  upstreamName = 'Latest name';
  assert.equal(await deliver(updatedEvent), 204);
  assert.equal(account.name, 'Latest name');

  const anotherEnable = {
    ...reenabledEvent,
    id: '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a25',
    time: '2026-10-19T14:07:12.481Z',
  };

  assert.equal(await deliver(anotherEnable), 204);
  assert.equal(account.bannedAt, localBan);
  assert.equal(account.banReason, 'unwelcomeBehavior');
  account.bannedAt = null;
  account.banReason = null;

  upstreamStatus = 500;
  assert.equal(await deliver(updatedEvent), 503);

  const anotherDisable = {
    ...disabledEvent,
    id: '0f6a2c39-8f3e-4d43-9b8e-1b0b6c4f7a26',
    time: anotherEnable.time,
  };

  upstreamStatus = 410;
  disabledAt = anotherDisable.time;
  failWrite = true;
  assert.equal(await deliver(anotherDisable), 503);
  failWrite = false;
  assert.equal(await deliver(anotherDisable), 204);
  assert.ok(account.bannedAt instanceof Date);
  assert.equal(upstreamReads, nameLookups + 4);
  assert.deepEqual(errors.map(({ eventId }) => eventId), [updatedEvent.id, anotherDisable.id]);
  assert.match(errors[0].error.stack, /Eternaltwin user lookup returned HTTP 500/);
  assert.ok(errors[1].error instanceof Error);
  const expectedTypes = [updatedEvent.event, anotherDisable.event];

  assert.deepEqual(errors.map(({ eventType }) => eventType), expectedTypes);
});

test('Eternaltwin bans delete brutes and re-enabling restores them with the regular name-conflict handling', {
  skip: !process.env.OBSERVATION_TEST_DATABASE_URL,
}, async (t) => {
  const fixture = await createSecurityDatabase();

  t.after(() => fixture.close());

  const { prisma } = fixture;

  await prisma.user.create({
    data: {
      id: userId,
      name: 'Webhook account',
    },
  });

  const brute = await prisma.brute.create({
    data: {
      name: 'Webhook brute',
      gender: 'male',
      userId,
    },
  });

  const readBrute = () => prisma.brute.findUniqueOrThrow({ where: { id: brute.id } });

  const app = express();
  const errors = [];

  initEternaltwinEvents(app, {
    config: {
      eternaltwin: {
        url: 'http://127.0.0.1:1',
        channel: 'test',
        secret: 'webhook-secret',
      },
    },
    logger: { error: (error) => errors.push(error) },
    prisma,
  });
  const baseUrl = await listen(t, app);

  const message = {
    ...event,
    event: 'MessageReceived',
    id: randomUUID(),
  };

  assert.equal(await postEvent(baseUrl, message), 204);
  assert.equal(await postEvent(baseUrl, message), 204);
  assert.equal(await prisma.notification.count({
    where: {
      userId,
      message: 'eternaltwinMessage',
    },
  }), 1);

  const revoke = {
    ...event,
    event: 'UserAccessRevoked',
    id: randomUUID(),
  };

  const setSession = () => prisma.$executeRaw`UPDATE "User" SET "sessionTokenHash" = decode('ff', 'hex') WHERE id = ${userId}::uuid`;
  const hasSession = async () => (await prisma.$queryRaw`SELECT "sessionTokenHash" IS NOT NULL AS active FROM "User" WHERE id = ${userId}::uuid`)[0].active;

  await setSession();
  assert.equal(await postEvent(baseUrl, revoke), 204);
  assert.equal(await hasSession(), false);
  await setSession();
  assert.equal(await postEvent(baseUrl, revoke), 204);
  assert.equal(await hasSession(), true);

  assert.equal(await postEvent(baseUrl, event), 204);
  assert.equal(await postEvent(baseUrl, {
    ...event,
    event: 'UserBanned',
    id: randomUUID(),
  }), 204);
  const deleted = await readBrute();

  assert.ok(deleted.deletedAt);
  assert.equal(deleted.deletionReason, BruteDeletionReason.BANNED_USER);
  assert.equal(await prisma.userLog.count({
    where: {
      userId,
      type: 'BANNED',
    },
  }), 1);

  await prisma.brute.create({
    data: {
      name: brute.name,
      gender: 'male',
    },
  });

  assert.equal(await postEvent(baseUrl, {
    ...event,
    event: 'UserEnabled',
    id: randomUUID(),
    time: '2026-10-19T14:04:12.481Z',
  }), 204);
  assert.ok((await readBrute()).deletedAt);
  assert.equal(await postEvent(baseUrl, {
    ...event,
    event: 'UserUnbanned',
    id: randomUUID(),
    time: '2026-10-19T14:05:12.481Z',
  }), 204);
  const restored = await readBrute();

  assert.equal(restored.deletedAt, null);
  assert.equal(restored.deletionReason, null);
  assert.equal(restored.name, `${brute.name}_unbanned`);
  assert.equal(await prisma.inventoryItem.count({
    where: {
      bruteId: brute.id,
      type: 'nameChange',
    },
  }), 1);
  assert.deepEqual(errors, []);
});

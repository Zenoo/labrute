import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { AchievementData, TitleRequirements } from '@labrute/core';
import express from 'express';
import {
  activityCatalog, publishReleaseNews, startActivitySync, syncActivityBatch,
} from '../lib/eternaltwinActivity.js';
import { syncTitleRequirements } from '../lib/syncTitleRequirements.js';
import { applyTitleMigration } from './helpers/titleMigration.mjs';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

test('release news links to one version and accepts duplicate keys without retrying rate limits', async (t) => {
  const config = {
    selfUrl: new URL('https://game.example/'),
    eternaltwin: {
      url: 'https://et.example/',
      clientRef: 'game',
      secret: 'test',
    },
  };

  const release = {
    version: '2.1.3',
    features: ['New arena'],
    fixes: ['Fixed portraits'],
  };

  const statuses = [201, 200, 429];

  const fetch = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://et.example/api/v1/activity/news');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.authorization, `Basic ${Buffer.from('game:test').toString('base64')}`);

    const body = JSON.parse(options.body);

    assert.equal(body.key, 'release-2.1.3');
    assert.equal(body.url, 'https://game.example/patch-notes/2.1.3');
    assert.equal(body.user_id, undefined);

    return new Response(null, { status: statuses.shift() });
  });

  await publishReleaseNews(config, release);
  await publishReleaseNews(config, {
    ...release,
    features: [],
    fixes: ['x'.repeat(250)],
  });
  await assert.rejects(publishReleaseNews(config, release), /HTTP 429/);
  assert.equal(fetch.mock.callCount(), 3);

  const texts = fetch.mock.calls.map((call) => JSON.parse(call.arguments[1].body).text);

  assert.deepEqual(texts[0], { 'en-US': 'MyBrute v2.1.3\nFeatures:\n- New arena\n\nFixes:\n- Fixed portraits' });
  assert.deepEqual(texts[1], { 'en-US': `${'MyBrute v2.1.3\nFixes:\n- '.padEnd(199, 'x')}…` });
});

test('local HTML fallback pauses sync before reading player stats', async (t) => {
  const calls = [];

  const {
    promise, resolve, reject,
  } = Promise.withResolvers();

  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([options.method, url.pathname]);

    return new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
  });

  startActivitySync({
    config: {
      isProduction: false,
      selfUrl: new URL('http://localhost:3000/'),
      eternaltwin: {
        url: 'http://localhost:40320/',
        clientRef: 'test',
        secret: 'test',
      },
    },
    prisma: { $queryRaw: () => assert.fail('stats read before registration') },
    logger: {
      warn: resolve,
      error: reject,
    },
  });

  assert.match(await promise, /Local activity sync paused/);
  assert.deepEqual(calls, [['PUT', '/api/v1/activity/catalog']]);
});

test('HTML stats responses leave pending deliveries untouched', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<!doctype html>', {
    headers: { 'content-type': 'text/html' },
  }));

  const prisma = {
    $queryRaw: async () => [{
      userId: randomUUID(),
      name: 'wins',
      total: 10,
      initial: null,
      tier: 0,
    }],
    $executeRaw: () => assert.fail('invalid stats response acknowledged'),
  };

  await assert.rejects(syncActivityBatch(prisma, {
    url: 'http://localhost:40320/',
    clientRef: 'test',
    secret: 'test',
  }), /stats returned HTTP 200 .*text\/html/);
});

test('production sync retries catalog registration before sending stats and backs off stats separately', async (t) => {
  const rows = Array.from({ length: 300 }, () => ({
    id: randomUUID(),
    userId: randomUUID(),
    name: 'wins',
    initial: 10,
    initialTier: 0,
    revision: 0,
  }));

  const requests = [];
  const timers = [];
  const warnings = [];
  const logs = [];
  const limits = [];
  const errors = [];
  const timeouts = [];
  let acknowledged = 0;
  let registrations = 0;

  t.mock.method(AbortSignal, 'timeout', (ms) => {
    timeouts.push(ms);

    return new AbortController().signal;
  });

  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    timers.push({
      callback,
      delay,
    });

    return { unref() {} };
  });
  t.mock.method(globalThis, 'fetch', async (_url, { method, body }) => {
    if (method === 'PUT') {
      registrations++;

      if (registrations === 1) {
        throw new DOMException('Timed out', 'TimeoutError');
      }

      return new Response(null, { status: 204 });
    }

    const request = JSON.parse(body);

    requests.push(request);

    if (requests.length === 1) {
      throw new DOMException('Timed out', 'TimeoutError');
    }

    return Response.json({
      items: request.items.map(({ user_id: userId }, index) => ({
        user_id: userId,
        status: index === 0 ? 'UnknownUser' : 'Ok',
      })),
    });
  });

  startActivitySync({
    config: {
      isProduction: true,
      selfUrl: new URL('https://example.org/'),
      eternaltwin: {
        url: 'https://example.org/',
        clientRef: 'test',
        secret: 'test',
      },
    },
    prisma: {
      $queryRaw: async (_query, limit) => {
        limits.push(limit);

        return limits.length > 3 ? [] : rows.slice(0, limit);
      },
      $executeRaw: async () => {
        acknowledged++;
      },
    },
    logger: {
      info: (entry) => logs.push(entry),
      warn: (warning) => warnings.push(warning),
      error: (entry) => errors.push(entry),
    },
  });

  const flush = () => new Promise((resolve) => {
    setImmediate(resolve);
  });

  await flush();
  assert.deepEqual(timeouts, [120000]);
  assert.equal(errors[0].resource, 'catalog');
  assert.equal(errors[0].error.name, 'TimeoutError');
  assert.deepEqual(limits, []);
  assert.equal(requests.length, 0);
  assert.equal(acknowledged, 0);
  const retryCatalog = timers.shift();

  assert.equal(retryCatalog.delay, 30000);
  retryCatalog.callback();
  await flush();
  assert.deepEqual(timeouts, [120000, 120000, 30000]);
  assert.equal(acknowledged, 0);
  assert.equal(requests[0].items.length, 25);
  assert.equal(timers[0].delay, 30000);
  assert.equal(warnings[0].nextBatchRows, 12);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].message, 'Eternaltwin activity catalog registered');
  assert.ok(logs[0].stats > 0);
  assert.ok(logs[0].durationMs >= 0);
  timers[0].callback();
  await flush();
  assert.equal(registrations, 2);
  assert.equal(acknowledged, 1);
  assert.equal(requests[1].silent, true);
  assert.deepEqual(requests[1].items, requests[0].items.slice(0, 12));
  assert.ok(logs[1].durationMs >= 0);
  assert.deepEqual(logs[1], {
    message: 'Eternaltwin activity stats processed',
    durationMs: logs[1].durationMs,
    silent: true,
    rows: 12,
    users: 12,
    accepted: 11,
    unknownUsers: 1,
  });
  assert.equal(timers[1].delay, 1000);
  timers[1].callback();
  await flush();
  assert.deepEqual(limits, [256, 12, 14]);
  assert.equal(logs.length, 3);

  // An empty queue makes no request and should not produce a success log.
  timers[2].callback();
  await flush();
  assert.equal(logs.length, 3);
  assert.equal(warnings.length, 1);
  assert.equal(errors.length, 1);
});

test('compiled activity catalog matches the game requirements', () => {
  const { stats } = activityCatalog(new URL('https://example.org/'));

  assert.equal(stats.length, Object.keys(TitleRequirements).length);
  assert.ok(stats.length <= 500);
  assert.ok(stats.flatMap((stat) => stat.goals).length <= 2000);

  for (const {
    key, name, goals, description,
  } of stats) {
    assert.ok(name['en-US']);
    assert.ok(Object.values(name).every((value) => value.length <= 100));
    assert.ok(Object.values(description).every((value) => value.length <= 500));

    for (const { title } of goals) {
      assert.ok(!title || Object.values(title).every((value) => value.length <= 100));
    }

    assert.deepEqual(goals.map(({ score }) => score), TitleRequirements[key]);
  }

  assert.equal(stats.find(({ key }) => key === 'wins').goals[0].title['en-US'], 'Scrapper');
});

test('one unknown user leaves all 24 accepted users queued for their live updates', {
  skip: !process.env.OBSERVATION_TEST_DATABASE_URL,
}, async (t) => {
  const fixture = await createSecurityDatabase();

  t.after(() => fixture.close());

  const { prisma } = fixture;
  const ids = Array.from({ length: 25 }, () => randomUUID());
  const unknown = ids[7];

  await prisma.user.createMany({
    data: ids.map((id, index) => ({
      id,
      name: `Activity${index}`,
    })),
  });

  // Every account earned a new tier while its historical import was pending.
  await prisma.titleProgress.createMany({
    data: ids.map((userId) => ({
      userId,
      name: 'wins',
      initial: 1,
      initialTier: 0,
      total: 250,
      tier: 2,
      revision: 1,
      pending: new Date(0),
    })),
  });

  const requests = [];

  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const request = JSON.parse(body);

    requests.push(request);

    // Responses need not arrive in request order.
    return Response.json({
      items: request.items.map(({ user_id: id }) => ({
        user_id: id,
        status: id === unknown ? 'UnknownUser' : 'Ok',
      })).reverse(),
    });
  });

  const sync = () => syncActivityBatch(prisma, {
    url: 'https://example.org/',
    clientRef: 'test',
    secret: 'test',
  });

  assert.equal(await sync(), true);
  assert.equal(requests[0].silent, true);
  assert.deepEqual(requests[0].items.map((item) => item.user_id).sort(), [...ids].sort());

  assert.equal(await sync(), true);
  assert.equal(requests[1].silent, false);
  assert.deepEqual(requests[1].items.map((item) => item.user_id).sort(),
    ids.filter((id) => id !== unknown).sort());

  for (const { stats } of requests[1].items) {
    assert.deepEqual(stats, {
      wins: 250,
    });
  }

  assert.equal(await sync(), false);
  assert.equal(await prisma.titleProgress.count({ where: { pending: { not: null } } }), 0);
});

test('migration, account and brute awards, retries and silent import', {
  skip: !process.env.OBSERVATION_TEST_DATABASE_URL,
}, async (t) => {
  const fixture = await createSecurityDatabase();

  t.after(() => fixture.close());

  const { prisma } = fixture;
  const userId = randomUUID();

  await prisma.user.create({
    data: {
      id: userId,
      name: 'Activity',
    },
  });

  const { id: bruteId } = await prisma.brute.create({
    data: {
      name: 'Activity',
      gender: 'male',
      userId,
    },
  });

  await prisma.achievement.createMany({
    data: [
      {
        userId,
        bruteId,
        name: 'wins',
        count: 240,
      },
      {
        userId,
        name: 'wins',
        count: 10,
      },
      {
        userId,
        bruteId,
        name: 'maxDamage',
        count: 200,
      },
      {
        userId,
        name: 'maxDamage',
        count: 150,
      },
    ],
  });

  await applyTitleMigration(prisma);

  assert.equal(await prisma.titleRequirement.count(), 0);
  await syncTitleRequirements(prisma);
  const requirements = await prisma.titleRequirement.findMany();

  assert.equal(requirements.length, Object.keys(TitleRequirements).length);

  for (const {
    name, scores, useMax,
  } of requirements) {
    assert.deepEqual(scores, TitleRequirements[name]);
    assert.equal(useMax, Boolean(AchievementData[name].max));
  }

  const account = () => prisma.titleProgress.findUniqueOrThrow({
    where: {
      userId_name: {
        userId,
        name: 'wins',
      },
    },
  });

  assert.equal((await account()).tier, 1);
  const baseline = await account();

  await syncTitleRequirements(prisma);
  assert.deepEqual(await account(), baseline);

  const update = (count) => prisma.achievement.update({
    where: {
      name_bruteId: {
        name: 'wins',
        bruteId,
      },
    },
    data: { count },
  });

  assert.equal(await prisma.titleProgress.count({ where: { bruteId } }), 0);
  await update(240);
  assert.deepEqual(await account(), baseline);

  await update(250);

  const earned = await prisma.titleProgress.findFirstOrThrow({
    where: {
      bruteId,
      name: 'wins',
    },
  });

  assert.equal(earned.tier, 1);
  await update(251);
  assert.deepEqual(await prisma.titleProgress.findUnique({ where: { id: earned.id } }), earned);

  await update(500);
  await update(10);
  assert.equal((await account()).tier, 2);
  assert.equal((await account()).total, 20);
  assert.equal((await prisma.titleProgress.findFirstOrThrow({
    where: {
      bruteId,
      name: 'wins',
    },
  })).tier, 2);

  const requests = [];
  const app = express();

  app.post('/api/v1/activity/stats', express.json(), (req, res) => {
    requests.push(req.body);

    if (requests.length === 1) {
      res.sendStatus(503);

      return;
    }

    res.json({
      items: req.body.items.map((item) => ({
        user_id: item.user_id,
        status: item.user_id === userId ? 'Ok' : 'UnknownUser',
        unlocked: [],
      })),
    });
  });

  const server = app.listen(0, '127.0.0.1');

  t.after(() => server.close());
  await once(server, 'listening');

  const sync = () => syncActivityBatch(prisma, {
    url: `http://127.0.0.1:${server.address().port}`,
    clientRef: 'test',
    secret: 'test',
  });

  await assert.rejects(sync(), /503/);
  assert.equal(await sync(), true);
  assert.deepEqual(requests[1], {
    silent: true,
    items: [{
      user_id: userId,
      stats: {
        wins: 250,
        maxDamage: 200,
      },
    }],
  });
  assert.equal(await sync(), true);
  assert.equal(requests[2].silent, false);
  assert.deepEqual(requests[2].items[0].stats, {
    wins: 20,
  });
  assert.equal(await sync(), false);

  const recipient = randomUUID();

  await prisma.user.create({
    data: {
      id: recipient,
      name: 'Recipient',
    },
  });
  await prisma.achievement.updateMany({
    where: { bruteId },
    data: { userId: recipient },
  });
  assert.equal((await account()).total, 10);
  assert.equal((await account()).tier, 2);
  assert.equal((await prisma.titleProgress.findFirstOrThrow({
    where: {
      userId,
      name: 'maxDamage',
    },
  })).total, 150);
  assert.equal((await prisma.titleProgress.findFirstOrThrow({
    where: {
      userId: recipient,
      name: 'wins',
    },
  })).total, 10);

  assert.equal(await sync(), true);
  assert.equal((await account()).pending, null);

  const unknown = await prisma.titleProgress.findFirstOrThrow({
    where: {
      userId: recipient,
      name: 'maxDamage',
    },
  });

  assert.equal(unknown.pending, null);
  assert.equal(await prisma.titleProgress.count({
    where: {
      userId: recipient,
      pending: { not: null },
    },
  }), 0);
  assert.equal(await sync(), false);

  // Even a changed threshold must not rebuild totals or requeue old awards.
  await prisma.titleRequirement.update({
    where: { name: 'wins' },
    data: { scores: [1000] },
  });
  const readProgress = () => prisma.titleProgress.findMany({ orderBy: { id: 'asc' } });
  const before = await readProgress();

  // A later catalog addition must also skip the historical backfill.
  await prisma.titleRequirement.delete({ where: { name: 'maxDamage' } });

  await syncTitleRequirements(prisma);
  assert.deepEqual(await readProgress(), before);
  const rule = await prisma.titleRequirement.findUniqueOrThrow({ where: { name: 'wins' } });

  assert.deepEqual(rule.scores, TitleRequirements.wins);

  // The next actual increment uses the refreshed thresholds.
  await prisma.achievement.create({
    data: {
      userId: recipient,
      name: 'wins',
      count: 100,
    },
  });
  await update(200);

  const recipientWins = await prisma.titleProgress.findFirstOrThrow({
    where: {
      userId: recipient,
      name: 'wins',
    },
  });

  assert.equal(recipientWins.total, 300);
  assert.equal(recipientWins.tier, 1);
  assert.equal((await account()).tier, 2);
  assert.equal((await account()).initial, null);
  assert.equal((await account()).pending, null);
  const unchanged = await prisma.titleProgress.findUnique({ where: { id: unknown.id } });

  assert.deepEqual(unchanged, unknown);

  await prisma.achievement.deleteMany({ where: { bruteId } });
  const progressById = (id) => prisma.titleProgress.findUniqueOrThrow({ where: { id } });

  assert.equal((await progressById(earned.id)).tier, 2);
  assert.equal((await progressById(recipientWins.id)).total, 100);
  assert.equal((await progressById(unknown.id)).total, 0);
});

test('raising a title threshold from 50 to 100 moves its goal and retains one award', {
  skip: !process.env.OBSERVATION_TEST_DATABASE_URL,
}, async (t) => {
  const fixture = await createSecurityDatabase();
  const { prisma } = fixture;
  const original = TitleRequirements.wins;

  t.after(() => {
    TitleRequirements.wins = original;

    return fixture.close();
  });

  await applyTitleMigration(prisma);
  const userId = randomUUID();

  await prisma.user.create({
    data: {
      id: userId,
      name: 'Threshold',
    },
  });

  const { id: bruteId } = await prisma.brute.create({
    data: {
      name: 'Threshold',
      gender: 'male',
      userId,
    },
  });

  const published = [];

  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    published.push(JSON.parse(body).items[0].stats);

    return Response.json({
      items: [{
        user_id: userId,
        status: 'Ok',
      }],
    });
  });

  const setThreshold = async (count) => {
    TitleRequirements.wins = [count, ...original.slice(1)];
    await syncTitleRequirements(prisma);
    const { stats } = activityCatalog(new URL('https://example.org/'));

    return stats.find(({ key }) => key === 'wins').goals[0];
  };

  const sync = () => syncActivityBatch(prisma, {
    url: 'https://example.org/',
    clientRef: 'test',
    secret: 'test',
  });

  const first = await setThreshold(50);

  const { id } = await prisma.achievement.create({
    data: {
      userId,
      bruteId,
      name: 'wins',
      count: 50,
    },
  });

  await sync();
  const raised = await setThreshold(100);

  assert.equal(first.score, 50);
  assert.equal(raised.score, 100);
  assert.deepEqual(raised.title, first.title);
  assert.equal(await sync(), false);

  for (const count of [51, 100, 500]) {
    await prisma.achievement.update({
      where: { id },
      data: { count },
    });
    await sync();
  }

  assert.deepEqual(published.map((stats) => stats.wins), [50, 51, 100, 500]);
  assert.equal(await prisma.titleProgress.count({
    where: {
      name: 'wins',
      tier: 2,
    },
  }), 2);
});

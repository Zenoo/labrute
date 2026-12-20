import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { CSRF_HEADER } from '@labrute/core';
import cookieParser from 'cookie-parser';
import express from 'express';
import { installCsrf } from '../lib/utils/middlewares/csrf.js';

test('CSRF refresh replaces stale cookies after rotation and reuses valid tokens', async (t) => {
  const app = express();
  let secret = 'previous fixture secret';

  app.use(cookieParser());
  installCsrf(app, () => secret);
  app.post('/api/protected', (_req, res) => res.sendStatus(204));

  const server = app.listen(0, '127.0.0.1');

  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');

  const base = `http://127.0.0.1:${server.address().port}/api`;

  const refresh = async (cookie) => {
    const response = await fetch(`${base}/csrf`, { headers: cookie ? { cookie } : {} });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');

    return {
      cookie: response.headers.get('set-cookie').split(';')[0],
      token: (await response.json()).csrfToken,
    };
  };

  const post = async ({ cookie, token }) => (await fetch(`${base}/protected`, {
    method: 'POST',
    headers: {
      cookie,
      [CSRF_HEADER]: token,
    },
  })).status;

  const old = await refresh();

  assert.equal(await post(old), 204);
  secret = 'new fixture secret';
  assert.equal(await post(old), 403);

  const current = await refresh(old.cookie);

  assert.notEqual(current.token, old.token);
  assert.deepEqual(await refresh(current.cookie), current);
  assert.equal(await post(current), 204);
  assert.equal(await post({
    ...current,
    token: old.token,
  }), 403);
});

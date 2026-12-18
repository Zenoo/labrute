import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mock, test } from 'node:test';
import {
  ExpectedError, ForbiddenError, LimitError, MissingElementError, NotFoundError, InvalidAPIUseError,
} from '@labrute/core';
import { Prisma } from '@labrute/prisma';
import express from 'express';

const logged = [];

mock.module('../lib/context.js', {
  namedExports: {
    DISCORD: () => ({
      sendError: (error) => logged.push(error),
    }),
  },
});
const { handleRequestError, sendError } = await import('../lib/utils/sendError.js');

const response = () => ({
  status(code) {
    this.code = code;

    return this;
  },
  send(body) {
    this.body = body;
  },
});

test('expected forbidden, conflict and not-found errors keep their intended HTTP status', () => {
  for (const [error, code] of [[new ForbiddenError('Admin required'), 403],
    [new LimitError('Reload case'), 409], [new NotFoundError('Case missing'), 404],
    [new MissingElementError('Missing'), 501], [new ExpectedError('Invalid'), 500]]) {
    const res = response();

    sendError(res, error);
    assert.equal(res.code, code);
    assert.equal(res.body, error.message);
  }

  assert.equal(logged.length, 0);
});

test('unexpected errors still return 500 and preserve error telemetry', () => {
  const error = new Error('Database unavailable');
  const res = response();

  sendError(res, error);
  assert.equal(res.code, 500);
  assert.equal(res.body, 'Internal Server Error');
  assert.equal(logged.at(-1), error);
});

test('invalid API usage returns a clear 400 without an alert', () => {
  const error = new InvalidAPIUseError({ id: 'actor' }, 'Invalid API use');
  const res = response();
  const before = logged.length;

  sendError(res, error);
  assert.equal(res.code, 400);
  assert.equal(res.body, 'Invalid API use');
  assert.equal(logged.length, before);
});

test('database errors return stable statuses and omit query and metadata', () => {
  const before = logged.length;

  for (const [code, status, message] of [
    ['P2023', 400, 'Bad Request'],
    ['P2025', 404, 'Not Found'],
    ['P2002', 409, 'Conflict'],
    ['P2034', 409, 'Conflict'],
    ['P2022', 500, 'Internal Server Error'],
    ['P2099', 500, 'Internal Server Error'],
  ]) {
    const error = new Prisma.PrismaClientKnownRequestError('Internal query with request values', {
      code,
      clientVersion: 'test',
      meta: { modelName: 'PrivateModel' },
    });

    const res = response();

    sendError(res, error);
    assert.equal(res.code, status);
    assert.equal(res.body, message);
  }

  const validation = new Prisma.PrismaClientValidationError('Secret query argument', { clientVersion: 'test' });
  const res = response();

  sendError(res, validation);
  assert.equal(res.code, 400);
  assert.equal(res.body, 'Bad Request');
  assert.equal(logged.length, before + 2);
});

test('Express parser and route errors return plain public messages', async (t) => {
  const app = express();

  app.use(express.json({ limit: 32 }));
  app.post('/parser', (_req, res) => res.sendStatus(204));
  app.get('/route', () => {
    throw new Error('Unpublished implementation detail');
  });
  app.use(handleRequestError);

  const server = app.listen(0, '127.0.0.1');

  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const before = logged.length;

  const outcomes = [
    ['{"private":', 400, 'Bad Request'],
    [JSON.stringify({ private: 'x'.repeat(60) }), 413, 'Payload Too Large'],
  ];

  for (const [body, status, message] of outcomes) {
    const res = await fetch(`${base}/parser`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

    assert.equal(res.status, status);
    assert.equal(await res.text(), message);
  }

  assert.equal(logged.length, before);
  const failure = await fetch(`${base}/route`);

  assert.equal(failure.status, 500);
  assert.match(failure.headers.get('content-type'), /^text\/plain/);
  assert.equal(await failure.text(), 'Internal Server Error');
  assert.equal(logged.length, before + 1);
});

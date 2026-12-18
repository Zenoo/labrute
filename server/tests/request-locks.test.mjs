import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { LimitError } from '@labrute/core';
import { lockAuthenticatedRequest, routesWithRequestLocks } from '../lib/utils/middlewares/locks.js';

const cookies = { '__Host-labrute-session': 'session-cookie' };

const registerRoutes = () => {
  const handlers = new Map();

  const app = {
    post: (path, handler) => handlers.set(`post ${path}`, handler),
    route(path) {
      const route = {
        patch(handler) {
          handlers.set(`patch ${path}`, (req, res, next) => {
            req.route = route;

            return handler(req, res, next);
          });
        },
      };

      return route;
    },
  };

  return {
    handlers,
    routes: routesWithRequestLocks(app),
  };
};

test('a verified account shares the lock for equivalent targets until the controller settles', async () => {
  const { handlers, routes } = registerRoutes();
  const path = '/api/brute/:name';
  let release;

  const wait = new Promise((resolve) => {
    release = resolve;
  });

  routes.patch(path, async (req) => {
    lockAuthenticatedRequest(req, req.userId);

    if (req.wait) {
      await wait;
    }
  });

  const handler = handlers.get(`patch ${path}`);
  const res = new EventEmitter();
  const errors = [];
  const onError = (error) => errors.push(error);

  const first = {
    userId: 'owner',
    params: { name: 'Fighter' },
    cookies,
    wait: true,
  };

  const second = {
    userId: 'owner',
    params: { name: 'fighter' },
    cookies,
  };

  const inFlight = handler(first, res, onError);

  try {
    await handler({
      ...second,
      userId: 'another-owner',
    }, res, onError);
    await handler({
      ...second,
      params: { name: 'another-fighter' },
    }, res, onError);
    await handler({
      ...second,
      cookies: {},
    }, res, onError);
    assert.deepEqual(errors, []);

    res.emit('finish');
    res.emit('close');
    await handler(second, res, onError);
    assert.equal(errors.length, 1);
    assert.ok(errors[0] instanceof LimitError);
  } finally {
    release();
    await inFlight;
  }

  await handler(second, res, onError);
  assert.equal(errors.length, 1);
});

test('a rejected controller releases its lock and forwards the error', async () => {
  const { handlers, routes } = registerRoutes();
  const path = '/api/user/settings';
  const failure = new Error('test failure');

  routes.patch(path, async (req) => {
    lockAuthenticatedRequest(req, 'owner');
    lockAuthenticatedRequest(req, 'owner');

    if (req.fail) {
      throw failure;
    }
  });

  const handler = handlers.get(`patch ${path}`);
  const errors = [];
  const onError = (error) => errors.push(error);

  await handler({
    params: {},
    cookies,
    fail: true,
  }, {}, onError);
  await handler({
    params: {},
    cookies,
  }, {}, onError);

  assert.deepEqual(errors, [failure]);
});

test('a guest controller keeps its synchronous path and forwards asynchronous errors', async () => {
  const { handlers, routes } = registerRoutes();
  const path = '/api/public';
  const failure = new Error('test failure');
  const errors = [];
  const onError = (error) => errors.push(error);

  routes.patch(path, (req) => {
    if (req.fail) {
      return {
        then(_resolve, reject) {
          reject(failure);
        },
      };
    }

    return undefined;
  });

  const handler = handlers.get(`patch ${path}`);

  assert.equal(handler({}, {}, onError), undefined);
  await handler({ fail: true }, {}, onError);
  assert.deepEqual(errors, [failure]);
});

test('parameter values containing separators keep distinct target locks', async () => {
  const { handlers, routes } = registerRoutes();
  const path = '/api/fixture/:first/:second';
  let release;

  const wait = new Promise((resolve) => {
    release = resolve;
  });

  routes.patch(path, async (req) => {
    lockAuthenticatedRequest(req, 'owner');

    if (req.wait) {
      await wait;
    }
  });

  const handler = handlers.get(`patch ${path}`);

  const inFlight = handler({
    params: {
      first: 'left:middle',
      second: 'right',
    },
    cookies,
    wait: true,
  }, {}, assert.fail);

  try {
    await handler({
      params: {
        first: 'left',
        second: 'middle:right',
      },
      cookies,
    }, {}, assert.fail);
  } finally {
    release();
    await inFlight;
  }
});

test('session restoration keeps its existing lock exemption', () => {
  const { handlers, routes } = registerRoutes();
  const handler = () => {};

  routes.post('/api/user/authenticate', handler);

  assert.equal(handlers.get('post /api/user/authenticate'), handler);
});

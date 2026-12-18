import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { mock, test } from 'node:test';

let send;
let clock = 0;

mock.module('../lib/context.js', {
  namedExports: {
    DISCORD: () => ({ logObject: (...args) => send(...args) }),
  },
});
const { logSecurityRejection } = await import('../lib/utils/securityRejectionLog.js');

const request = {
  method: 'GET',
  route: { path: '/api/brute/:name' },
  url: '/private-query',
  headers: { authorization: 'private-token' },
  security: { fingerprint: 'private-fingerprint' },
};

const nextWindow = (t) => {
  clock += 60000;
  t.mock.method(Date, 'now', () => clock);
};

test('repeated rejections are sampled and only the route pattern is sent', async (t) => {
  nextWindow(t);
  const messages = [];

  send = async (...details) => {
    messages.push(details);
  };

  const id = randomUUID();

  for (let i = 0; i < 1000; i++) {
    logSecurityRejection(id, 'headers-tampering', request);
  }

  let inspected = 0;

  logSecurityRejection(id, 'headers-tampering', {
    get route() {
      inspected++;

      return request.route;
    },
  });
  assert.equal(inspected, 0);
  assert.deepEqual(messages, [[{ endpoint: 'GET /api/brute/:name' }, 'Headers tampering detected']]);
  await setImmediate();
  clock += 60000;
  logSecurityRejection(id, 'headers-tampering', request);
  assert.equal(messages.length, 2);
  await setImmediate();
});

test('slow or failing log transport has bounded pending work', async (t) => {
  nextWindow(t);
  const failures = [];

  send = () => new Promise((_resolve, reject) => {
    failures.push(reject);
  });

  for (let i = 0; i < 100; i++) {
    logSecurityRejection(randomUUID(), 'unrecognized-fingerprint', request);
  }

  assert.equal(failures.length, 4);

  for (const reject of failures) {
    reject(new Error('transport unavailable'));
  }

  await setImmediate();

  let sent = 0;

  send = () => {
    sent++;
    throw new Error('transport setup failed');
  };

  for (let i = 0; i < 10; i++) {
    assert.doesNotThrow(() => logSecurityRejection(randomUUID(), 'unrecognized-fingerprint', request));
  }

  assert.equal(sent, 10);
});

test('distinct accounts still share the per-minute security alert budget', async (t) => {
  nextWindow(t);
  let count = 0;

  send = async () => {
    count++;
  };

  for (let i = 0; i < 30; i++) {
    logSecurityRejection(randomUUID(), 'unrecognized-fingerprint', request);
    await setImmediate();
  }

  assert.equal(count, 20);
  clock += 60000;
  logSecurityRejection(randomUUID(), 'unrecognized-fingerprint', request);
  assert.equal(count, 21);
  await setImmediate();
});

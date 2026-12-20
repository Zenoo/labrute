import assert from 'node:assert/strict';
import {
  after, before, mock, test,
} from 'node:test';
import Cryptr from 'cryptr';
import { createSecurityDatabase } from './helpers/securityDatabase.mjs';

mock.module('../lib/context.js', {
  namedExports: {
    GLOBAL: { init: async () => {} },
    DISCORD: () => ({ sendError() {} }),
  },
});
mock.module('../lib/utils/auth.js', {
  namedExports: { auth: async () => ({ admin: true }) },
});

const { Configs } = await import('../lib/controllers/Configs.js');
const { readConfig } = await import('../lib/config.js');
const skip = !process.env.OBSERVATION_TEST_DATABASE_URL;
let fixture;
let db;

const previousKey = 'legacy fixture key stored in the database';
const envKey = 'replacement config encryption key for tests';

before(async () => {
  if (!skip) {
    fixture = await createSecurityDatabase();
    db = fixture.prisma;
  }
});
after(async () => fixture?.close());

test('startup rotates legacy config atomically before loading overrides', { skip }, async () => {
  const start = () => readConfig({ CRYPTR_SECRET: envKey }, db);
  const oldCipher = new Cryptr(previousKey);
  const url = 'https://dino.example';
  const ciphertext = oldCipher.encrypt(url);

  await db.config.createMany({
    data: [
      {
        key: 'CRYPTR_SECRET',
        value: previousKey,
      },
      {
        key: 'DINORPG_URL',
        value: ciphertext,
      },
      {
        key: 'ZZ_INVALID',
        value: 'corrupted',
      },
    ],
  });

  await assert.rejects(start(), /ZZ_INVALID/);
  assert.equal((await db.config.findUniqueOrThrow({ where: { key: 'DINORPG_URL' } })).value, ciphertext);
  assert.ok(await db.config.findUnique({ where: { key: 'CRYPTR_SECRET' } }));
  await db.config.delete({ where: { key: 'ZZ_INVALID' } });

  const instances = await Promise.all([start(), start()]);

  for (const config of instances) {
    assert.equal(config.dinoRpgUrl, url);
  }

  const migrated = await db.config.findUniqueOrThrow({ where: { key: 'DINORPG_URL' } });

  assert.equal(new Cryptr(envKey).decrypt(migrated.value), url);
  assert.equal((await start()).dinoRpgUrl, url);
  const reloaded = await db.config.findUniqueOrThrow({ where: { key: 'DINORPG_URL' } });

  assert.equal(reloaded.value, migrated.value);
  assert.equal(await db.config.findUnique({ where: { key: 'CRYPTR_SECRET' } }), null);
});

const invoke = async (handler, body) => {
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;

      return this;
    },
    send(value) {
      this.body = value;
    },
    set() {},
  };

  await handler({ body }, response);

  return response;
};

test('config routes validate values and keep the encryption key out of the database', { skip }, async (t) => {
  const previous = process.env.CRYPTR_SECRET;

  process.env.CRYPTR_SECRET = envKey;
  t.after(() => {
    if (previous === undefined) {
      delete process.env.CRYPTR_SECRET;
    } else {
      process.env.CRYPTR_SECRET = previous;
    }
  });

  assert.equal((await invoke(Configs.set(db), {
    key: 'CRYPTR_SECRET',
    value: 'rejected fixture',
  })).statusCode, 403);
  assert.equal((await invoke(Configs.set(db), {
    key: 'CORS_REGEX',
    value: '[',
  })).statusCode, 400);
  assert.equal(await db.config.findUnique({ where: { key: 'CORS_REGEX' } }), null);
  assert.equal((await invoke(Configs.decrypt(db), { value: 'invalid' })).statusCode, 400);

  const url = 'https://config.example';

  const set = await invoke(Configs.set(db), {
    key: 'DINORPG_URL',
    value: url,
  });

  assert.equal(set.statusCode, 200);
  assert.equal((await invoke(Configs.decrypt(db), set.body)).body.decrypted, url);
  assert.equal(await db.config.findUnique({ where: { key: 'CRYPTR_SECRET' } }), null);
});

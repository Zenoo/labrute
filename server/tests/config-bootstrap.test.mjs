import assert from 'node:assert/strict';
import { test } from 'node:test';
import Cryptr from 'cryptr';
import {
  emptyConfig, readConfig, readTelemetryConfig,
} from '../lib/config.js';

const envSecrets = {
  NODE_ENV: 'production',
  COOKIE_SECRET: 'test cookie secret used only by fixtures',
  CSRF_SECRET: 'test csrf secret used only by fixtures',
  CRYPTR_SECRET: 'test config key used only by fixtures',
};

const configDatabase = (rows, legacy = null) => ({
  config: {
    findUnique: async () => legacy,
    findMany: async () => rows,
  },
});

test('production rejects missing and development signing secrets before using the database', async () => {
  for (const [key, values] of [
    ['COOKIE_SECRET', [undefined, '', emptyConfig.cookieSecret]],
    ['CSRF_SECRET', [undefined, ' '.repeat(32), emptyConfig.csrfSecret]],
  ]) {
    for (const value of values) {
      await assert.rejects(readConfig({
        ...envSecrets,
        [key]: value,
      }, {}), new RegExp(key));
    }
  }

  const development = await readConfig({});

  assert.equal(development.cookieSecret, emptyConfig.cookieSecret);
  assert.equal(development.csrfSecret, emptyConfig.csrfSecret);
});

test('production telemetry boots before the database fingerprint secret is available', async () => {
  const env = envSecrets;
  const telemetry = readTelemetryConfig(env);

  assert.equal(telemetry.isProduction, true);
  assert.deepEqual(telemetry.eternaltwin, emptyConfig.eternaltwin);
  await assert.rejects(readConfig(env), /FP_AES_SECRET/);

  const secret = 'synthetic-fingerprint-secret-32!!';
  const cryptr = new Cryptr(env.CRYPTR_SECRET);

  const database = configDatabase([{
    key: 'FP_AES_SECRET',
    value: cryptr.encrypt(secret),
  }]);

  const config = await readConfig(env, database);

  assert.equal(config.fpAesSecret, secret);
  assert.deepEqual(readTelemetryConfig(env), {
    isProduction: config.isProduction,
    eternaltwin: config.eternaltwin,
  });

  // A successful telemetry bootstrap must not bypass full production validation.
  database.config.findMany = async () => [{
    key: 'FP_AES_SECRET',
    value: cryptr.encrypt('short'),
  }];

  await assert.rejects(readConfig(env, database), /FP_AES_SECRET/);
});

test('legacy keys require migration and invalid overrides preserve environment settings', async () => {
  const env = {
    ...envSecrets,
    CORS_REGEX: '^https://local\\.example$',
    FP_AES_SECRET: 'fallback fingerprint secret for fixtures',
  };

  const cipher = new Cryptr(env.CRYPTR_SECRET);

  const database = configDatabase([
    {
      key: 'CORS_REGEX',
      value: cipher.encrypt('['),
    },
    {
      key: 'FP_AES_SECRET',
      value: 'unreadable',
    },
  ]);

  const config = await readConfig(env, database);

  assert.equal(config.fpAesSecret, env.FP_AES_SECRET);
  assert.equal(config.corsRegex.source, new RegExp(env.CORS_REGEX).source);

  await assert.rejects(readConfig({
    ...env,
    CRYPTR_SECRET: undefined,
  }, database), /CRYPTR_SECRET/);
  await assert.rejects(readConfig(env, configDatabase([], { key: 'CRYPTR_SECRET' })), /migration/);
});

test('telemetry preserves legacy Eternaltwin environment aliases and modern precedence', async () => {
  const legacyEnv = {
    NODE_ENV: 'production',
    ETWIN_URL: 'https://legacy.example/',
    ETWIN_CLIENT_ID: 'legacy-client',
    ETWIN_CLIENT_SECRET: 'legacy-secret',
  };

  assert.deepEqual(readTelemetryConfig(legacyEnv).eternaltwin, {
    ...emptyConfig.eternaltwin,
    url: legacyEnv.ETWIN_URL,
    clientRef: legacyEnv.ETWIN_CLIENT_ID,
    secret: legacyEnv.ETWIN_CLIENT_SECRET,
  });

  const env = {
    ...legacyEnv,
    ...envSecrets,
    ETERNALTWIN_URL: 'https://modern.example/',
    ETERNALTWIN_CLIENT_REF: 'modern-client',
    ETERNALTWIN_SECRET: 'modern-secret',
    ETERNALTWIN_APP: 'custom-app',
    ETERNALTWIN_CHANNEL: 'custom-channel',
    FP_AES_SECRET: 'synthetic-fingerprint-secret-32!!',
  };

  const telemetry = readTelemetryConfig(env);
  const config = await readConfig(env);

  assert.deepEqual(telemetry.eternaltwin, {
    url: env.ETERNALTWIN_URL,
    clientRef: env.ETERNALTWIN_CLIENT_REF,
    secret: env.ETERNALTWIN_SECRET,
    app: env.ETERNALTWIN_APP,
    channel: env.ETERNALTWIN_CHANNEL,
  });
  assert.deepEqual(telemetry.eternaltwin, config.eternaltwin);
  assert.equal(readTelemetryConfig({}).isProduction, false);
});

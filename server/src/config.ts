import type { Prisma, PrismaClient } from '@labrute/prisma';
import * as dotenv from 'dotenv';
import {
  configCipher, configOverrideKeys, defaultFingerprintSecret, legacyConfigKey,
  requireProductionSecret, validateConfigOverride,
} from './configOverrides.js';
import { migrateConfigEncryption } from './utils/migrateConfigEncryption.js';

/**
 * Configuration for the Eternaltwin client.
 *
 * The Eternaltwin client is used for authentication and logs.
 */
export type EternaltwinConfig = {
  /**
   * Absolute URL to the Eternaltwin root.
   */
  readonly url: string;

  /**
   * OAuth client reference (uuid or key).
   *
   * This should match the app as register on Eternaltwin server.
   * For apps registered through the Eternaltwin config `seed.app.<key>`,
   * the value should be `<key>@clients`.
   */
  readonly clientRef: string;

  /**
   * Secret shared with the Eternalfest server.
   *
   * For apps registered through the Eternaltwin config, it corresponds
   * to `seed.app.<key>.secret`.
   */
  readonly secret: string;

  /**
   * Name of the app as registered with Eternaltwin.
   *
   * (First part of the client key).
   */
  readonly app: string;

  /**
   * Name of the channel as register with Eternaltwin.
   *
   * (Second part of the client key).
   */
  readonly channel: string;
}

/**
 * Configuration for the Discord client.
 *
 * The discord client is used for logs and notifcations.
 */
export type DiscordConfig = {
  /**
   * Discord webhook id
   */
  readonly webhookId: string;

  /**
   * Discord webhook token (secret)
   */
  readonly webhookToken: string;
}

/**
 * Server configuration
 */
export type Config = {
  /**
   * Boolean indicating if the server should run in production mode.
   */
  readonly isProduction: boolean;

  /**
   * Port used to bind the HTTP server.
   */
  readonly port: number;

  /**
   * Absolute URL to website root, as visible externally.
   */
  readonly selfUrl: URL;

  /**
   * Regular expression used to match CORS origins.
   */
  readonly corsRegex: RegExp;

  /**
   * Secret used to sign cookies.
   */
  readonly cookieSecret: string;

  /**
   * Secret used to sign CSRF tokens.
   */
  readonly csrfSecret: string;

  /**
   * Fingerprint secret, used to derive the receipt signing key.
   */
  readonly fpAesSecret: string;

  /**
   * Configuration for the Eternaltwin client.
   */
  readonly eternaltwin: EternaltwinConfig;

  /**
   * Configuration for the Discord client used for notifications (optional).
   */
  readonly discordNotifications: DiscordConfig | null;

  /**
   * Configuration for the Discord client used for logs (optional).
   */
  readonly discordLogs: DiscordConfig | null;

  /**
   * Configuration for the Discord client used for rank ups (optional).
   */
  readonly discordRankUps: DiscordConfig | null;

  /**
   * Configuration for the Discord client used for releases (optional).
   */
  readonly discordReleases: DiscordConfig | null;

  /**
   * Configuration for the Discord client used for known issues (optional).
   */
  readonly discordKnownIssues: DiscordConfig | null;

  /**
   * Discord known issues message ID
   */
  readonly discordKnownIssuesMessageId: string;

  /**
   * Absolute URL to the DinoRPG website.
   */
  readonly dinoRpgUrl: string;
}

export type TelemetryConfig = Pick<Config, 'isProduction' | 'eternaltwin'>;

export const emptyConfig: Config = {
  isProduction: false,
  port: 50380,
  selfUrl: new URL('http://localhost:3000/'),
  corsRegex: /^http:\/\/localhost(:\d+)?$/,
  cookieSecret: 'dev',
  csrfSecret: 'dev2',
  eternaltwin: {
    url: 'http://localhost:50320/',
    clientRef: 'brute_dev@clients',
    secret: 'dev',
    app: 'brute',
    channel: 'dev',
  },
  discordNotifications: null,
  discordLogs: null,
  discordRankUps: null,
  discordReleases: null,
  discordKnownIssues: null,
  discordKnownIssuesMessageId: '1310056621774471241',
  dinoRpgUrl: 'https://dinorpg.eternaltwin.org',
  fpAesSecret: defaultFingerprintSecret,
};

/**
 * Read the port value based on the provided env value.
 *
 * Returns a default port if the value is missing or invalid.
 *
 * @param envPort Value of the `PORT` environment variable.
 */
export function readPort(envPort: string | undefined) {
  if (typeof envPort === 'string') {
    const numPort = parseInt(envPort, 10);

    if (!Number.isNaN(numPort)) {
      return numPort;
    }
  }

  return emptyConfig.port;
}

/**
 * Read the self-URL value based on the provided env value.
 *
 * Returns a default port if the value is missing or invalid.
 *
 * @param envSelfUrl Value of the `SELF_URL` environment variable.
 */
export function readSelfUrl(envSelfUrl: string | undefined): URL {
  if (typeof envSelfUrl === 'string') {
    try {
      const selfUrl = new URL(envSelfUrl);

      if (selfUrl.protocol === 'http:' || selfUrl.protocol === 'https:') {
        return selfUrl;
      }
    } catch {
      // fall through and return default
    }
  }

  return emptyConfig.selfUrl;
}

/**
 * Regular expression used to match CORS origins.
 */
export function readCorsRegex(envCorsRegex: string | undefined) {
  if (typeof envCorsRegex === 'string') {
    try {
      return new RegExp(envCorsRegex);
    } catch {
      // fall through and return default
    }
  }

  // Default: only allow localhost (safer for development)
  return /^http:\/\/localhost(:\d+)?$/;
}

export function readStringEnv<Default extends string | undefined>(
  envValue: string | undefined,
  defaultValue: Default,
) {
  if (typeof envValue === 'string') {
    return envValue;
  }

  return defaultValue;
}

/**
 * Resolve telemetry before instrumented modules and database configuration are loaded.
 */
export function readTelemetryConfig(env: Record<string, string | undefined>): TelemetryConfig {
  return {
    isProduction: env.NODE_ENV === 'production',
    eternaltwin: {
      url: env.ETERNALTWIN_URL ?? env.ETWIN_URL ?? emptyConfig.eternaltwin.url,
      clientRef: env.ETERNALTWIN_CLIENT_REF
        ?? env.ETWIN_CLIENT_ID
        ?? emptyConfig.eternaltwin.clientRef,
      secret: env.ETERNALTWIN_SECRET ?? env.ETWIN_CLIENT_SECRET ?? emptyConfig.eternaltwin.secret,
      app: env.ETERNALTWIN_APP ?? emptyConfig.eternaltwin.app,
      channel: env.ETERNALTWIN_CHANNEL ?? emptyConfig.eternaltwin.channel,
    },
  };
}

/**
 * Read the provided environment recorded and build a config object.
 */
export async function readConfig(
  env: Record<string, string | undefined>,
  prisma?: PrismaClient | Prisma.TransactionClient,
): Promise<Config> {
  const { isProduction, eternaltwin } = readTelemetryConfig(env);
  const port = readPort(env.PORT);
  const selfUrl = readSelfUrl(env.SELF_URL);
  let corsRegex = readCorsRegex(env.CORS_REGEX);

  const cookieSecret = isProduction
    ? requireProductionSecret('COOKIE_SECRET', env.COOKIE_SECRET, emptyConfig.cookieSecret)
    : readStringEnv(env.COOKIE_SECRET, emptyConfig.cookieSecret);

  const csrfSecret = isProduction
    ? requireProductionSecret('CSRF_SECRET', env.CSRF_SECRET, emptyConfig.csrfSecret)
    : readStringEnv(env.CSRF_SECRET, emptyConfig.csrfSecret);

  let fpAesSecret = readStringEnv(env.FP_AES_SECRET, emptyConfig.fpAesSecret);

  const legacy = await prisma?.config.findUnique({
    where: { key: legacyConfigKey },
    select: { key: true },
  });

  if (legacy && prisma) {
    // Admin edits validate inside an existing transaction. Only startup can rotate the key.
    if (!('$transaction' in prisma)) {
      throw new Error('Config encryption migration requires server startup.');
    }

    await migrateConfigEncryption(prisma, env.CRYPTR_SECRET);
  }

  const configVars = await prisma?.config.findMany({
    where: { key: { in: [...configOverrideKeys] } },
    select: {
      key: true,
      value: true,
    },
  }) ?? [];

  const cryptr = configVars.length ? configCipher(env) : undefined;

  let rawDiscordNotifId = env.DISCORD_WEBHOOK_ID;
  let rawDiscordNotifToken = env.DISCORD_WEBHOOK_TOKEN;
  let rawDiscordLogId = env.DISCORD_LOGS_WEBHOOK_ID;
  let rawDiscordLogToken = env.DISCORD_LOGS_WEBHOOK_TOKEN;
  let rawDiscordRankUpId = env.DISCORD_RANKUP_WEBHOOK_ID;
  let rawDiscordRankUpToken = env.DISCORD_RANKUP_WEBHOOK_TOKEN;
  let rawDiscordReleasesId = env.DISCORD_RELEASES_WEBHOOK_ID;
  let rawDiscordReleasesToken = env.DISCORD_RELEASES_WEBHOOK_TOKEN;
  let rawDiscordKnownIssuesId = env.DISCORD_KNOWN_ISSUES_WEBHOOK_ID;
  let rawDiscordKnownIssuesToken = env.DISCORD_KNOWN_ISSUES_WEBHOOK_TOKEN;
  let { discordKnownIssuesMessageId } = emptyConfig;

  let dinoRpgUrl = env.DINORPG_URL ?? emptyConfig.dinoRpgUrl;

  for (const { key, value } of configVars) {
    let decryptedValue;

    try {
      decryptedValue = cryptr?.decrypt(value);
    } catch {
      // Log the key only. Neither stored values nor decryption errors belong in the logs.
      process.emitWarning(`Ignoring unreadable config override: ${key}`);
      continue;
    }

    if (decryptedValue === undefined
      || !validateConfigOverride(key, decryptedValue, isProduction)) {
      process.emitWarning(`Ignoring invalid config override: ${key}`);
      continue;
    }

    switch (key) {
      case 'DISCORD_WEBHOOK_ID':
        rawDiscordNotifId = decryptedValue;
        break;
      case 'DISCORD_WEBHOOK_TOKEN':
        rawDiscordNotifToken = decryptedValue;
        break;
      case 'DISCORD_LOGS_WEBHOOK_ID':
        rawDiscordLogId = decryptedValue;
        break;
      case 'DISCORD_LOGS_WEBHOOK_TOKEN':
        rawDiscordLogToken = decryptedValue;
        break;
      case 'DISCORD_RANKUP_WEBHOOK_ID':
        rawDiscordRankUpId = decryptedValue;
        break;
      case 'DISCORD_RANKUP_WEBHOOK_TOKEN':
        rawDiscordRankUpToken = decryptedValue;
        break;
      case 'DISCORD_RELEASES_WEBHOOK_ID':
        rawDiscordReleasesId = decryptedValue;
        break;
      case 'DISCORD_RELEASES_WEBHOOK_TOKEN':
        rawDiscordReleasesToken = decryptedValue;
        break;
      case 'DISCORD_KNOWN_ISSUES_WEBHOOK_ID':
        rawDiscordKnownIssuesId = decryptedValue;
        break;
      case 'DISCORD_KNOWN_ISSUES_WEBHOOK_TOKEN':
        rawDiscordKnownIssuesToken = decryptedValue;
        break;
      case 'DISCORD_KNOWN_ISSUES_MESSAGE_ID':
        discordKnownIssuesMessageId = decryptedValue;
        break;
      case 'DINORPG_URL':
        dinoRpgUrl = decryptedValue;
        break;
      case 'FP_AES_SECRET':
        fpAesSecret = decryptedValue;
        break;
      case 'CORS_REGEX':
        corsRegex = new RegExp(decryptedValue);
        break;
      default:
        break;
    }
  }

  let discordNotifications: DiscordConfig | null = null;

  if (typeof rawDiscordNotifId === 'string' && typeof rawDiscordNotifToken === 'string') {
    discordNotifications = {
      webhookId: rawDiscordNotifId,
      webhookToken: rawDiscordNotifToken,
    };
  }

  let discordLogs: DiscordConfig | null = null;

  if (typeof rawDiscordLogId === 'string' && typeof rawDiscordLogToken === 'string') {
    discordLogs = {
      webhookId: rawDiscordLogId,
      webhookToken: rawDiscordLogToken,
    };
  }

  let discordRankUps: DiscordConfig | null = null;

  if (typeof rawDiscordRankUpId === 'string' && typeof rawDiscordRankUpToken === 'string') {
    discordRankUps = {
      webhookId: rawDiscordRankUpId,
      webhookToken: rawDiscordRankUpToken,
    };
  }

  let discordReleases: DiscordConfig | null = null;

  if (typeof rawDiscordReleasesId === 'string' && typeof rawDiscordReleasesToken === 'string') {
    discordReleases = {
      webhookId: rawDiscordReleasesId,
      webhookToken: rawDiscordReleasesToken,
    };
  }

  let discordKnownIssues: DiscordConfig | null = null;

  if (typeof rawDiscordKnownIssuesId === 'string' && typeof rawDiscordKnownIssuesToken === 'string') {
    discordKnownIssues = {
      webhookId: rawDiscordKnownIssuesId,
      webhookToken: rawDiscordKnownIssuesToken,
    };
  }

  if (!fpAesSecret || (isProduction
    && (fpAesSecret.length < 32 || fpAesSecret === emptyConfig.fpAesSecret))) {
    throw new Error('Configure a strong FP_AES_SECRET (at least 32 characters) in production');
  }

  return {
    isProduction,
    port,
    selfUrl,
    corsRegex,
    cookieSecret,
    csrfSecret,
    eternaltwin,
    discordNotifications,
    discordLogs,
    discordRankUps,
    discordReleases,
    discordKnownIssues,
    discordKnownIssuesMessageId,
    dinoRpgUrl,
    fpAesSecret,
  };
}

/** Load only environment-based telemetry settings before database initialization. */
export function loadTelemetryConfig(): TelemetryConfig {
  dotenv.config();

  return readTelemetryConfig(process.env);
}

/**
 * Load the configuration from the ambient environment.
 *
 * As part of this resolution, if a `.env` file is present in the current
 * working directory, it is loaded and applied to the process environment.
 */
export async function loadConfig(
  prisma?: PrismaClient | Prisma.TransactionClient,
): Promise<Config> {
  dotenv.config();

  return readConfig(process.env, prisma);
}

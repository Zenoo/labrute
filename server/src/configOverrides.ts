import Cryptr from 'cryptr';

export const configOverrideKeys = [
  'DISCORD_WEBHOOK_ID',
  'DISCORD_WEBHOOK_TOKEN',
  'DISCORD_LOGS_WEBHOOK_ID',
  'DISCORD_LOGS_WEBHOOK_TOKEN',
  'DISCORD_RANKUP_WEBHOOK_ID',
  'DISCORD_RANKUP_WEBHOOK_TOKEN',
  'DISCORD_RELEASES_WEBHOOK_ID',
  'DISCORD_RELEASES_WEBHOOK_TOKEN',
  'DISCORD_KNOWN_ISSUES_WEBHOOK_ID',
  'DISCORD_KNOWN_ISSUES_WEBHOOK_TOKEN',
  'DISCORD_KNOWN_ISSUES_MESSAGE_ID',
  'DINORPG_URL',
  'FP_AES_SECRET',
  'CORS_REGEX',
] as const;

const overrideKeys = new Set<string>(configOverrideKeys);

export const legacyConfigKey = 'CRYPTR_SECRET';
export const defaultFingerprintSecret = 'default_secret_key_32bytes!';

export const isConfigOverrideKey = (key: unknown): key is typeof configOverrideKeys[number] => (
  typeof key === 'string' && overrideKeys.has(key)
);

const strongSecret = (value: string | undefined, defaultValue: string): value is string => (
  typeof value === 'string' && value.trim().length >= 32 && value !== defaultValue
);

export const requireProductionSecret = (
  key: string, value: string | undefined, defaultValue: string,
) => {
  if (!strongSecret(value, defaultValue)) {
    throw new Error(`Configure a strong ${key} (at least 32 characters) in production`);
  }

  return value;
};

export const configCipher = (env: Record<string, string | undefined> = process.env) => {
  if (env.NODE_ENV === 'production') {
    return new Cryptr(requireProductionSecret(legacyConfigKey, env.CRYPTR_SECRET, 'dev'));
  }

  return new Cryptr(env.CRYPTR_SECRET?.trim() ? env.CRYPTR_SECRET : 'dev');
};

export const validateConfigOverride = (key: string, value: unknown, isProduction: boolean) => {
  if (!isConfigOverrideKey(key) || typeof value !== 'string' || !value.trim() || value.length > 4096) {
    return false;
  }

  switch (key) {
    case 'FP_AES_SECRET':
      return !isProduction || strongSecret(value, defaultFingerprintSecret);

    case 'DINORPG_URL': {
      try {
        const url = new URL(value);

        return url.protocol === 'https:' || url.protocol === 'http:';
      } catch {
        return false;
      }
    }

    case 'CORS_REGEX':
      try {
        new RegExp(value);

        return true;
      } catch {
        return false;
      }

    default:
      return key.endsWith('_ID') ? /^\d+$/.test(value) : !/\s/.test(value);
  }
};

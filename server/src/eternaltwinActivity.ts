import { readFileSync } from 'node:fs';
import {
  AchievementData, RaretyOrder, type Release, TitleRequirements,
} from '@labrute/core';
import {
  AchievementName, Prisma, PrismaClient, type TitleProgress,
} from '@labrute/prisma';
import type { ServerContext } from './context.js';
import { emptyConfig, type EternaltwinConfig } from './config.js';
import { formatRelease } from './utils/formatRelease.js';

const locales = ['en-US', 'fr-FR', 'es-SP', 'de-DE', 'it-IT', 'pt-PT'];

// EternalTwin identifies a goal by stat key and score. Only the tier is stable
// when the count required to earn a title changes.
const tierKey = (name: AchievementName) => `${name}.tier`;

export const activityCatalog = (base: URL) => {
  const translations = locales.map((locale) => {
    // This file is copied to the build by tsconfig.achievements
    const path = new URL(`./locales/${locale.slice(0, 2)}/achievement.json`, import.meta.url);

    const common = JSON.parse(readFileSync(new URL('common.json', path), 'utf8')) as { titles: string };

    return {
      ...JSON.parse(readFileSync(path, 'utf8')),
      titles: common.titles,
    } as Record<string, string>;
  });

  const text = (key: string) => Object.fromEntries(locales.flatMap((locale, index) => {
    const value = translations[index]?.[key]?.trim();

    return value ? [[locale, value]] : [];
  }));

  const titles = text('titles');

  return {
    stats: Object.values(AchievementName).flatMap((key) => {
      const { illustration, rarety } = AchievementData[key];

      const name = text(key);

      const stat = {
        key,
        name,
        description: text(`${key}.description`),
        icon: base.protocol === 'https:' && illustration
          ? new URL(`/images/achievements/${illustration}`, base).href : undefined,
        rarity: RaretyOrder.indexOf(rarety),
        goals: [],
      };

      return [stat, {
        ...stat,
        key: tierKey(key),
        name: Object.fromEntries(Object.entries(name).map(([locale, label]) => [
          locale, `${titles[locale]} - ${label}`,
        ])),
        goals: TitleRequirements[key].map((threshold, index) => {
          const title = text(`${key}.title.${index + 1}`);

          return {
            score: index + 1,
            description: Object.fromEntries(Object.entries(name).map(([locale, label]) => [
              locale, `${label} x ${threshold}`,
            ])),
            points: 1,
            title: Object.keys(title).length ? title : undefined,
          };
        }),
      }];
    }),
  };
};

class ActivityHtmlResponse extends Error {}

// Each progress row sends two values (total and earned tier).
const maxBatchRows = 256;
const statsTimeoutMs = 30000;

class ActivityStatsTimeout extends Error {
  constructor(
    readonly rows: number,
    readonly users: number,
    readonly silent: boolean,
    readonly cause: unknown,
  ) {
    super(`Eternaltwin stats timed out after ${statsTimeoutMs}ms`);
  }
}

const send = async (config: EternaltwinConfig, resource: 'catalog' | 'stats' | 'news', body: unknown) => {
  const credentials = Buffer.from(`${config.clientRef}:${config.secret}`).toString('base64');

  const response = await fetch(new URL(`/api/v1/activity/${resource}`, config.url), {
    method: resource === 'catalog' ? 'PUT' : 'POST',
    headers: {
      authorization: `Basic ${credentials}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(resource === 'stats' ? statsTimeoutMs : 10000),
    redirect: 'error',
  });

  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();

  const expected = {
    catalog: response.status === 204,
    stats: response.status === 200 && contentType === 'application/json',
    news: response.status === 201 || (response.status === 200 && contentType !== 'text/html'),
  };

  if (!expected[resource]) {
    await response.body?.cancel();

    const message = `Eternaltwin ${resource} returned HTTP ${response.status} (${contentType ?? 'no content type'})`;

    if (response.status === 200 && contentType === 'text/html') {
      throw new ActivityHtmlResponse(message);
    }

    throw new Error(message);
  }

  return response;
};

const hasCredentials = (config: ServerContext['config']) => !!config.eternaltwin.secret
  && (!config.isProduction || config.eternaltwin.secret !== emptyConfig.eternaltwin.secret);

export const publishReleaseNews = async (config: ServerContext['config'], release: Release) => {
  if (!hasCredentials(config)) {
    return;
  }

  const { version } = release;
  const summary = formatRelease(release);
  const characters = Array.from(summary);

  const response = await send(config.eternaltwin, 'news', {
    key: `release-${version}`,
    text: {
      'en-US': characters.length > 200 ? `${characters.slice(0, 199).join('').trimEnd()}…` : summary,
    },
    url: new URL(`/patch-notes/${version}`, config.selfUrl).href,
  });

  await response.body?.cancel();
};

export const syncActivityBatch = async (
  prisma: PrismaClient,
  config: EternaltwinConfig,
  limit = maxBatchRows,
  logger?: Pick<ServerContext['logger'], 'info'>,
) => {
  // Use the same clock and precision as the trigger, even across different hosts.
  const rows = await prisma.$queryRaw<TitleProgress[]>`
    SELECT * FROM "TitleProgress"
    WHERE pending <= statement_timestamp()::timestamptz(3)
    ORDER BY pending LIMIT ${limit}
  `;

  const users = new Map<string, Record<string, number>>();
  const silent = rows[0]?.initial != null;

  const batch = rows.filter(({
    userId, name, initial, initialTier, total, tier,
  }) => {
    if (!userId || (initial !== null) !== silent || (!users.has(userId) && users.size >= 25)) {
      return false;
    }

    const stats = users.get(userId) ?? {};

    stats[name] = initial ?? total;
    stats[tierKey(name)] = initialTier ?? tier;
    users.set(userId, stats);

    return true;
  });

  if (!batch.length) {
    return false;
  }

  let result: { items: { user_id: string, status: string }[] };
  const started = performance.now();

  try {
    const response = await send(config, 'stats', {
      silent,
      items: Array.from(users, ([userId, stats]) => ({
        user_id: userId,
        stats,
      })),
    });

    result = await response.json() as typeof result;
  } catch (error) {
    // A timeout may happen while waiting for headers or reading the response body.
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ActivityStatsTimeout(batch.length, users.size, silent, error);
    }

    throw error;
  }

  if (result.items.length !== users.size || result.items.some((item) => !users.has(item.user_id)
    || (item.status !== 'Ok' && item.status !== 'UnknownUser'))) {
    throw new Error('Invalid Eternaltwin activity response');
  }

  const accepted = new Set(result.items.filter((item) => item.status === 'Ok').map((item) => item.user_id));

  logger?.info({
    message: 'Eternaltwin activity stats processed',
    durationMs: Math.round(performance.now() - started),
    silent,
    rows: batch.length,
    users: users.size,
    accepted: accepted.size,
    unknownUsers: users.size - accepted.size,
  });

  // Acknowledge only the revisions sent. Unknown users may authorize the game later.
  const values = batch.map(({
    id, revision, userId,
  }) => Prisma.sql`(${id}::uuid, ${revision}::int, ${accepted.has(userId ?? '')})`);

  await prisma.$executeRaw`
    UPDATE "TitleProgress" p SET
      initial = CASE WHEN sent.ok THEN NULL ELSE p.initial END,
      "initialTier" = CASE WHEN sent.ok THEN NULL ELSE p."initialTier" END,
      pending = CASE
        WHEN NOT sent.ok THEN now() + interval '1 day'
        WHEN p.initial IS NOT NULL AND p.revision > 0 THEN now()
        ELSE NULL END
    FROM (VALUES ${Prisma.join(values)}) AS sent(id, revision, ok)
    WHERE p.id = sent.id AND p.revision = sent.revision
  `;

  return true;
};

export const startActivitySync = ({
  config, prisma, logger,
}: ServerContext) => {
  const et = config.eternaltwin;

  if (!hasCredentials(config)) {
    return;
  }

  let registered = false;
  let batchRows = maxBatchRows;
  let retryDelay = 30000;

  const run = async () => {
    let delay = 30000;
    let started = performance.now();

    try {
      if (!registered) {
        const catalog = activityCatalog(config.selfUrl);

        await send(et, 'catalog', catalog);
        registered = true;
        logger.info({
          message: 'Eternaltwin activity catalog registered',
          durationMs: Math.round(performance.now() - started),
          stats: catalog.stats.length,
        });
      }

      started = performance.now();

      if (await syncActivityBatch(prisma, et, batchRows, logger)) {
        // Recover throughput gradually once the upstream service responds quickly.
        if (batchRows < maxBatchRows && performance.now() - started < statsTimeoutMs / 4) {
          batchRows = Math.min(maxBatchRows, batchRows + Math.ceil(batchRows / 8));
        }

        delay = 1000;
      }

      retryDelay = 30000;
    } catch (error) {
      // Older local CLI builds serve the web app for unrecognized API routes.
      if (error instanceof ActivityHtmlResponse && !config.isProduction
        && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(et.url).hostname)) {
        logger.warn(`${error.message}. Local activity sync paused. Start an Eternaltwin server `
          + 'with the activity API and restart LaBrute to resume pending deliveries.');

        return;
      }

      delay = retryDelay;
      retryDelay = Math.min(retryDelay * 2, 900000);

      if (error instanceof ActivityStatsTimeout) {
        // The user cap or a mixed queue can make the actual batch smaller than the limit.
        batchRows = Math.max(1, Math.floor(error.rows / 2));
        logger.warn({
          message: error.message,
          durationMs: Math.round(performance.now() - started),
          rows: error.rows,
          users: error.users,
          silent: error.silent,
          nextBatchRows: batchRows,
          retryInMs: delay,
        });
      } else {
        logger.error({
          message: 'Eternaltwin activity sync failed',
          resource: registered ? 'stats' : 'catalog',
          durationMs: Math.round(performance.now() - started),
          retryInMs: delay,
          error,
        });
      }
    }

    setTimeout(() => {
      void run();
    }, delay).unref();
  };

  void run();
};

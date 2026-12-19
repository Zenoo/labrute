import { readFileSync } from 'node:fs';
import {
  AchievementData, RaretyOrder, TitleRequirements,
} from '@labrute/core';
import {
  AchievementName, Prisma, PrismaClient, type TitleProgress,
} from '@labrute/prisma';
import type { ServerContext } from './context.js';
import { emptyConfig, type EternaltwinConfig } from './config.js';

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

const send = async (config: EternaltwinConfig, resource: 'catalog' | 'stats', body: unknown) => {
  const credentials = Buffer.from(`${config.clientRef}:${config.secret}`).toString('base64');

  const response = await fetch(new URL(`/api/v1/activity/${resource}`, config.url), {
    method: resource === 'catalog' ? 'PUT' : 'POST',
    headers: {
      authorization: `Basic ${credentials}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });

  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();

  const expected = resource === 'catalog'
    ? response.status === 204
    : response.status === 200 && contentType === 'application/json';

  if (!expected) {
    await response.body?.cancel();

    const message = `Eternaltwin ${resource} returned HTTP ${response.status} (${contentType ?? 'no content type'})`;

    if (response.status === 200 && contentType === 'text/html') {
      throw new ActivityHtmlResponse(message);
    }

    throw new Error(message);
  }

  return response;
};

export const syncActivityBatch = async (prisma: PrismaClient, config: EternaltwinConfig) => {
  // Use the same clock and precision as the trigger, even across different hosts.
  const rows = await prisma.$queryRaw<TitleProgress[]>`
    SELECT * FROM "TitleProgress"
    WHERE pending <= statement_timestamp()::timestamptz(3)
    ORDER BY pending LIMIT 2000
  `;

  const users = new Map<string, Record<string, number>>();
  const silent = rows[0]?.initial != null;

  const batch = rows.filter(({
    userId, name, initial, initialTier, total, tier,
  }) => {
    if (!userId || (initial !== null) !== silent || (!users.has(userId) && users.size >= 100)) {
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

  const response = await send(config, 'stats', {
    silent,
    items: Array.from(users, ([userId, stats]) => ({
      user_id: userId,
      stats,
    })),
  });

  const result = await response.json() as { items: { user_id: string, status: string }[] };

  if (result.items.length !== users.size || result.items.some((item) => !users.has(item.user_id)
    || (item.status !== 'Ok' && item.status !== 'UnknownUser'))) {
    throw new Error('Invalid Eternaltwin activity response');
  }

  const accepted = new Set(result.items.filter((item) => item.status === 'Ok').map((item) => item.user_id));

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

  if (!et.secret || (config.isProduction && et.secret === emptyConfig.eternaltwin.secret)) {
    return;
  }

  let registered = false;
  let retryDelay = 30000;

  const run = async () => {
    let delay = 30000;

    try {
      if (!registered) {
        await send(et, 'catalog', activityCatalog(config.selfUrl));
        registered = true;
      }

      if (await syncActivityBatch(prisma, et)) {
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

      logger.error({
        message: 'Eternaltwin activity sync failed',
        error,
      });
    }

    setTimeout(() => {
      void run();
    }, delay).unref();
  };

  void run();
};

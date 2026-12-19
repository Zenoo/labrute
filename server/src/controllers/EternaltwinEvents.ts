import { createHash, timingSafeEqual } from 'node:crypto';
import { readUserStoreEvent } from '@eternaltwin/core/user/user-store-event';
import type { Express } from 'express';
import bodyParser from 'body-parser';
import type { ServerContext } from '../context.js';
import { emptyConfig } from '../config.js';
import { syncEternaltwinUser } from '../utils/user/syncEternaltwinUser.js';

export const initEternaltwinEvents = (
  app: Express,
  {
    config, logger, prisma,
  }: Pick<ServerContext, 'config' | 'logger' | 'prisma'>,
) => {
  const { channel, secret } = config.eternaltwin;
  const enabled = secret && (!config.isProduction || secret !== emptyConfig.eternaltwin.secret);
  const credentials = Buffer.from(`eternaltwin.${channel}:${secret}`).toString('base64');
  const expected = createHash('sha256').update(credentials).digest();

  app.get('/api/eternaltwin/messages', (_req, res) => {
    res.redirect(new URL('/messages', config.eternaltwin.url).href);
  });

  app.post('/api/eternaltwin/events', (req, res, next) => {
    const authorization = /^Basic (\S+)$/i.exec(req.get('authorization') ?? '');
    const received = createHash('sha256').update(authorization?.[1] ?? '').digest();

    if (!timingSafeEqual(received, expected) || !enabled) {
      res.set('WWW-Authenticate', 'Basic realm="Eternaltwin events"').sendStatus(401);

      return;
    }

    next();
  }, bodyParser.json({ limit: '8kb' }), async (req, res) => {
    const event = readUserStoreEvent(req.body);

    if (!event) {
      res.sendStatus(204);

      return;
    }

    try {
      await syncEternaltwinUser(prisma, config.eternaltwin.url, event);
      res.sendStatus(204);
    } catch (error) {
      logger.error({
        message: 'Eternaltwin event could not be applied',
        eventId: event.id,
        eventType: event.event.description,
        error,
      });

      res.sendStatus(503);
    }
  });
};

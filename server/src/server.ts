import express from 'express';
import { Version } from '@labrute/core';
import bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import { installCsrf } from './utils/middlewares/csrf.js';
import schedule from 'node-schedule';
import { GLOBAL, ServerContext } from './context.js';
import { syncTitleRequirements } from './syncTitleRequirements.js';
import { startActivitySync } from './eternaltwinActivity.js';
import { dailyJob } from './dailyJob.js';
import './i18n.js';
import { initRoutes } from './routes.js';
import { readyCheck } from './utils/middlewares/readyCheck.js';
import { ServerState } from './utils/ServerState.js';
import { securityCheck } from './utils/middlewares/securityCheck.js';
import { initEternaltwinEvents } from './controllers/EternaltwinEvents.js';
import { clearLegacySessionCookies } from './utils/session.js';
import { browserApiCors } from './utils/middlewares/browserApiCors.js';
import { handleRequestError } from './utils/sendError.js';

export async function main(cx: ServerContext) {
  await syncTitleRequirements(cx.prisma);

  cx.logger.info(`Server started (v${Version})`);

  const app = express();
  const { port } = cx.config;

  // Trust the reverse proxy so req.secure/protocol reflect the external TLS connection.
  app.set('trust proxy', cx.config.isProduction);

  // The webhook authenticates independently of the browser and game middleware.
  initEternaltwinEvents(app, cx);

  app.use(browserApiCors(cx.config));

  // Cookie parser
  app.use(cookieParser(cx.config.cookieSecret));

  app.use((req, res, next) => {
    clearLegacySessionCookies(req, res, cx.config.selfUrl.hostname);
    next();
  });

  installCsrf(app, () => cx.config.csrfSecret);

  app.use(bodyParser.json({
    limit: '1mb',
  }));
  app.use(
    bodyParser.urlencoded({
      extended: true,
      limit: '1mb',
    }),
  );
  app.use(readyCheck);
  app.use(securityCheck);

  app.listen(port, () => {
    // Update server state to hold traffic
    ServerState.setReady(false);

    startActivitySync(cx);
    cx.logger.info(`Server listening on port ${port}`);

    // Trigger daily job
    dailyJob(cx.prisma)().catch((error: Error) => {
      cx.discord.sendError(error);
    });

    // Initialize daily scheduler
    schedule.scheduleJob('0 0 * * *', dailyJob(cx.prisma));
  });

  initRoutes(app, cx.config, cx.prisma);
  app.use(handleRequestError);
}

/**
 * Initialize the global context, then run `main`
 */
export function mainWrapper() {
  // Note: We don't dispose the global context since the server is expected to
  // run forever
  return main(GLOBAL);
}

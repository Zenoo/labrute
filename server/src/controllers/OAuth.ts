import { randomBytes, timingSafeEqual } from 'node:crypto';
import { EternaltwinNodeClient } from '@eternaltwin/client-node';
import { ErrorCode } from '@eternaltwin/client-node/error';
import { AuthType } from '@eternaltwin/core/auth/auth-type';
import { GetAccessTokenError, RfcOauthClient } from '@eternaltwin/oauth-client-http/rfc-oauth-client';
import {
  checkPredictableHeaders,
  ExpectedError,
  ForbiddenError,
  LimitError,
  OAuthTokenRequest,
  UsersAuthenticateResponse,
  UserWithBrutesBodyColor,
  Version,
} from '@labrute/core';
import {
  InventoryItemType, Prisma, PrismaClient, UserLogType,
} from '@labrute/prisma';
import { trace } from '@opentelemetry/api';
import type { Request, Response } from 'express';
import urlJoin from 'url-join';
import { Config } from '../config.js';
import { LOGGER } from '../context.js';
import { createUserLog } from '../utils/createUserLog.js';
import { sendError } from '../utils/sendError.js';
import { ServerState } from '../utils/ServerState.js';
import { translate } from '../utils/translate.js';
import { verifyFingerprintEvent, registerFingerprintIdentity } from '../utils/fingerprintEvent.js';
import { getIdentifierRestrictions } from '../utils/identifierSanctions.js';
import { getBrowserId } from '../utils/browserId.js';
import { traced } from '../utils/trace.js';
import {
  isAppealReferenceCollision, retryAppealReferenceCollision,
} from '../utils/retryAppealReferenceCollision.js';
import { recordAccountObservation } from '../utils/accountObservations.js';
import { getClientIp } from '../utils/clientIp.js';
import { bannedAccountMessage } from '../utils/user/bannedAccountMessage.js';
import { issueSession } from '../utils/session.js';

const oauthBrowserCookie = '__Host-labrute-oauth';
const oauthStateLifetime = 15 * 60 * 1000;
const maxPendingOAuthStates = 10000;

const isOAuthNonce = (value: unknown): value is string => (
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
);

export class OAuth {
  #oauthClient: RfcOauthClient;

  #eternaltwinClient: EternaltwinNodeClient;

  #prisma: PrismaClient;
  #pendingStates = new Map<string, { browser: string; expiresAt: number }>();

  public constructor(config: Config, prisma: PrismaClient) {
    this.#oauthClient = new RfcOauthClient({
      authorizationEndpoint: new URL(urlJoin(config.eternaltwin.url, 'oauth/authorize')),
      tokenEndpoint: new URL(urlJoin(config.eternaltwin.url, 'oauth/token')),
      callbackEndpoint: new URL(urlJoin(config.selfUrl.toString(), 'oauth/callback')),
      clientId: config.eternaltwin.clientRef,
      clientSecret: config.eternaltwin.secret,
    });
    this.#eternaltwinClient = new EternaltwinNodeClient(new URL(config.eternaltwin.url));
    this.#prisma = prisma;
  }

  public redirect(req: Request, res: Response) {
    try {
      const now = Date.now();

      // Attempts share one lifetime and are stored in issuance order.
      for (const [state, attempt] of this.#pendingStates) {
        if (attempt.expiresAt > now) {
          break;
        }

        this.#pendingStates.delete(state);
      }

      if (this.#pendingStates.size >= maxPendingOAuthStates) {
        throw new LimitError('Too many pending OAuth sign-ins');
      }

      const existingBrowser: unknown = req.cookies?.[oauthBrowserCookie];

      const browser = isOAuthNonce(existingBrowser)
        ? existingBrowser : randomBytes(32).toString('base64url');

      const state = randomBytes(32).toString('base64url');
      const url = this.#oauthClient.getAuthorizationUri('base', state);

      this.#pendingStates.set(state, {
        browser,
        expiresAt: now + oauthStateLifetime,
      });

      res.set('Cache-Control', 'no-store');
      res.cookie(oauthBrowserCookie, browser, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: oauthStateLifetime,
      });
      res.send({
        url,
      });
    } catch (error) {
      sendError(res, error);
    }
  }

  public async token(
    req: Request<never, never, OAuthTokenRequest>,
    res: Response<UsersAuthenticateResponse>,
  ) {
    let oauthUserId: string | undefined;

    try {
      if (!req.body?.code || typeof req.body.code !== 'string') {
        throw new ExpectedError('Invalid code');
      }

      // Validate the receipt, verified browser, header binding and purpose before any account writes.
      const { fingerprint } = verifyFingerprintEvent(req.body.eventId, req);
      const browserId = getBrowserId(req);

      if (!browserId) {
        throw new ForbiddenError('Missing or invalid browser ID. Reload the page.');
      }

      try {
        checkPredictableHeaders(req.headers);
      } catch {
        throw new ForbiddenError('Invalid predictable headers');
      }

      const { state } = req.body;
      const browser: unknown = req.cookies?.[oauthBrowserCookie];
      const attempt = isOAuthNonce(state) ? this.#pendingStates.get(state) : undefined;

      if (!attempt || attempt.expiresAt <= Date.now() || !isOAuthNonce(browser)
        || !timingSafeEqual(Buffer.from(attempt.browser), Buffer.from(browser))) {
        throw new ForbiddenError('Invalid or expired OAuth state. Start signing in again.');
      }

      // Consume synchronously before exchanging the code so concurrent callbacks cannot reuse it.
      this.#pendingStates.delete(state);

      // Keep provider response details out of errors sent back to the browser.
      const self = await this.#oauthClient.getAccessToken(req.body.code)
        .then(({ accessToken }) => this.#eternaltwinClient.getAuthSelf({ auth: accessToken }))
        .catch((error: unknown) => {
          if (error instanceof GetAccessTokenError && (
            error.eternaltwin?.code === ErrorCode.OauthCodeTimeError
            || error.eternaltwin?.code === ErrorCode.OauthCodeFormatError
          )) {
            throw new ExpectedError('Invalid or expired OAuth code');
          }

          throw new Error('Eternaltwin OAuth exchange failed');
        });

      if (self.type !== AuthType.AccessToken) {
        throw new Error('Invalid auth type');
      }

      oauthUserId = self.user.id;
      trace.getActiveSpan()?.addEvent('getAuthSelf', { 'user.id': self.user.id });

      // Get user's IP
      const ip = getClientIp(req);

      if (ip) {
        // Check if the IP is banned
        const bannedIp = await ServerState.isIpBanned(this.#prisma, ip);

        if (bannedIp) {
          throw new ForbiddenError(translate('ipBanned', null));
        }
      }

      const restrictions = await traced('oauth.token.getIdentifierRestrictions', () => getIdentifierRestrictions(
        this.#prisma, self.user.id, browserId, fingerprint,
      ));

      if (restrictions.browserRestricted) {
        throw new ForbiddenError(translate('banned', null));
      }

      if (restrictions.fingerprintRestricted) {
        throw new ForbiddenError(translate('fingerprintBanned', null));
      }

      const { user: etwinUser } = self;
      const { id } = etwinUser;
      const name = etwinUser.displayName.current.value;

      const include: Prisma.UserInclude = {
        brutes: {
          where: { deletedAt: null },
          orderBy: [
            { favorite: 'desc' },
            { createdAt: 'asc' },
          ],
        },
        following: {
          select: { id: true },
        },
        notifications: {
          where: { read: false },
        },
      };

      const updateUser = () => traced('oauth.token.updateUser', () => this.#prisma.user.update({
        where: {
          id,
          bannedAt: null,
        },
        data: { name },
        include,
      }));

      let user: UserWithBrutesBodyColor;

      try {
        user = await updateUser();
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2025') {
          throw error;
        }

        try {
          user = await retryAppealReferenceCollision(() => traced('oauth.token.createUser', () => this.#prisma.user.create({
            data: {
              id,
              name,
              fingerprints: [fingerprint],
              // 5 free favorite fights
              inventory: {
                create: {
                  type: InventoryItemType.favoriteFight,
                  count: 5,
                },
              },
            },
            include,
          })));

          const account = JSON.stringify({
            id: user.id,
            name: user.name,
          }).replace(/`/g, '\\u0060'); // Keep account names inside the Discord log's code block.

          LOGGER.info(`User account created ${account}`);
        } catch (createError) {
          if (!(createError instanceof Prisma.PrismaClientKnownRequestError)
            || createError.code !== 'P2002' || isAppealReferenceCollision(createError)) {
            throw createError;
          }

          // A concurrent login may have created the account. The update still guards against bans.
          user = await updateUser();
        }
      }

      // Check if user is banned
      if (user.bannedAt) {
        if (user.banReason === 'account_deleted') {
          throw new ForbiddenError(translate('deletedAccount', user));
        } else {
          throw new ForbiddenError(bannedAccountMessage(user));
        }
      }

      if (!user.fingerprints.includes(fingerprint)) {
        await registerFingerprintIdentity(this.#prisma, user.id, fingerprint);
        user.fingerprints.push(fingerprint);
      }

      await recordAccountObservation(this.#prisma, user.id, req);

      const modifiers = await ServerState.getModifiers(this.#prisma);
      const currentEvent = await ServerState.getCurrentEvent(this.#prisma);

      await issueSession(this.#prisma, req, res, user.id, browserId);

      // Connect log
      createUserLog(this.#prisma, {
        type: UserLogType.CONNECT,
        userId: user.id,
      });

      res.send({
        user,
        modifiers,
        currentEvent,
        version: Version,
      });
    } catch (error: unknown) {
      // A conditional write can reject a banned account or a ban committed during login.
      // Fetch the explanation only on this failure path, never before a successful write.
      if (oauthUserId && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        const rejected = await traced('oauth.token.rejectedAccount', () => this.#prisma.user.findUnique({
          where: { id: oauthUserId },
          select: {
            id: true,
            bannedAt: true,
            banReason: true,
            lang: true,
            banAppealCode: true,
            appealReference: true,
          },
        }));

        if (rejected?.bannedAt) {
          const message = rejected.banReason === 'account_deleted'
            ? translate('deletedAccount', rejected)
            : bannedAccountMessage(rejected);

          sendError(res, new ForbiddenError(message));

          return;
        }
      }

      sendError(res, error);
    }
  }
}

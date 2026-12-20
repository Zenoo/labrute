import { CSRF_COOKIE_NAME, CSRF_TOKEN_MAX_AGE } from '@labrute/core';
import { doubleCsrf } from 'csrf-csrf';
import type express from 'express';

export const installCsrf = (app: express.Express, getSecret: () => string) => {
  // CSRF config
  const {
    generateToken,
    doubleCsrfProtection,
  } = doubleCsrf({
    getSecret,
    cookieName: CSRF_COOKIE_NAME,
    cookieOptions: {
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: CSRF_TOKEN_MAX_AGE,
    },
    ignoredMethods: ['HEAD', 'OPTIONS'],
    // Disable CSRF for /api/user/:userId/done since it's used externally by other games
    skipCsrfProtection: (req) => req.path.startsWith('/api/user/') && req.path.endsWith('/done'),
  });

  // CSRF getter
  app.get('/api/csrf', (req, res) => {
    // Reuse valid tokens across tabs. Replace stale cookies after a secret rotation
    // instead of throwing a 403 on the very endpoint used to recover from one.
    const csrfToken = generateToken(req, res, false, false);

    res.set('Cache-Control', 'no-store');
    res.json({ csrfToken });
  });

  // CSRF middleware
  app.use(doubleCsrfProtection);

  // Silence CSRF errors
  const csrfErrorSilencer: express.ErrorRequestHandler = (err: Error, _req, res, next) => {
    if (err && err.name === 'ForbiddenError' && err.message === 'invalid csrf token') {
      return res.status(403).json({ message: 'Invalid CSRF token' });
    }

    return next(err);
  };

  app.use(csrfErrorSilencer);
};

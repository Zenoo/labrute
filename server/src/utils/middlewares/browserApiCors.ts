import { sharedWebOrigins } from '@labrute/core';
import cors from 'cors';
import type { RequestHandler } from 'express';
import type { Config } from '../../config.js';

const externalGameStatusPath = /^\/api\/user\/[^/]+\/done\/?$/i;

export const publicGameCors: RequestHandler = (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.removeHeader('Access-Control-Allow-Credentials');
  next();
};

export const browserApiCors = ({
  selfUrl, isProduction, corsRegex,
}: Pick<Config, 'selfUrl' | 'isProduction' | 'corsRegex'>): RequestHandler => {
  const sharedDeployment = sharedWebOrigins.includes(selfUrl.origin);
  const allowedOrigins = new Set(sharedDeployment ? sharedWebOrigins : [selfUrl.origin]);
  const allowLocalOrigins = !sharedDeployment && !isProduction;

  const gamePreflight = cors({
    origin: true,
    credentials: true,
    maxAge: 600,
  });

  const publicPreflight = cors({
    origin: '*',
    methods: ['GET', 'HEAD'],
  });

  return (req, res, next) => {
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];

    const allowed = origin
      ? allowedOrigins.has(origin) || (allowLocalOrigins && (site === 'same-origin' || corsRegex.test(origin)))
      : site !== 'same-site' && site !== 'cross-site';

    const preflight = req.method === 'OPTIONS';

    // The status route handles its own public response headers. Match its path
    // here only when handling preflights or exempting an external caller.
    if ((!allowed || preflight) && (req.method === 'GET' || req.method === 'HEAD' || preflight)
      && externalGameStatusPath.test(req.path)) {
      return preflight ? publicPreflight(req, res, next) : publicGameCors(req, res, next);
    }

    // Reject the request itself before any endpoint can process same-site cookies.
    if (!allowed) {
      res.status(403).json({ message: 'Origin not allowed' });

      return;
    }

    if (preflight) {
      return gamePreflight(req, res, next);
    }

    // Keep cache variants distinct, including responses to requests without Origin.
    res.vary('Origin');

    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }

    return next();
  };
};

import { LimitError } from '@labrute/core';
import type {
  Express, Request, RequestHandler,
} from 'express';
import { hasSessionCookie } from '../session.js';

type RouteLocks = {
  hasParams: boolean;
  active: Set<string>;
};

const routeLocks = new WeakMap<object, RouteLocks>();
const requestLocks = new WeakMap<object, string>();

export const lockAuthenticatedRequest = (req: Request, userId: string) => {
  const route = routeLocks.get(req.route as object);

  if (!route || requestLocks.has(req) || !hasSessionCookie(req)) {
    return;
  }

  // The set already identifies the route and method. Static routes only need the account ID.
  let key = userId;

  if (route.hasParams) {
    // Length prefixes distinguish decoded targets even when a value contains a separator.
    for (const name in req.params) {
      if (Object.prototype.hasOwnProperty.call(req.params, name)) {
        const value = req.params[name]?.toLowerCase();

        key += value === undefined ? ':-:' : `:${value.length}:${value}`;
      }
    }
  }

  if (route.active.has(key)) {
    throw new LimitError('Too many requests');
  }

  route.active.add(key);
  requestLocks.set(req, key);
};

export const routesWithRequestLocks = (app: Express) => {
  const register = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (
    <Params, ResponseBody, RequestBody, RequestQuery>(
      path: string,
      ...handlers: [
        ...RequestHandler<Params, ResponseBody, RequestBody, RequestQuery>[],
        RequestHandler<Params, ResponseBody, RequestBody, RequestQuery>,
      ]
    ) => {
      const controller = handlers.pop();

      if (!controller) {
        throw new Error(`Missing controller for ${method} ${path}`);
      }

      if (method === 'post' && path === '/api/user/authenticate') {
        app[method](path, ...handlers, controller);

        return;
      }

      const route = app.route(path);
      const active = new Set<string>();

      routeLocks.set(route, {
        hasParams: /[:*]/.test(path),
        active,
      });

      const release = (req: object) => {
        const key = requestLocks.get(req);

        if (key !== undefined) {
          active.delete(key);
          requestLocks.delete(req);
        }
      };

      route[method]<Params, ResponseBody, RequestBody, RequestQuery>(
        ...handlers, (req, res, next) => {
          const canAcquireLock = hasSessionCookie(req);

          try {
            const result: unknown = controller(req, res, next);

            if (typeof (result as PromiseLike<unknown> | undefined)?.then !== 'function') {
              if (canAcquireLock) {
                release(req);
              }

              return;
            }

            const pending = Promise.resolve(result);

            if (!canAcquireLock) {
              return pending.catch(next);
            }

            // The controller can keep running after its response finishes or closes.
            return pending.then(
              () => release(req),
              (error: unknown) => {
                release(req);
                next(error);
              },
            );
          } catch (error) {
            if (canAcquireLock) {
              release(req);
            }

            next(error);
          }
        },
      );
    }
  );

  return {
    get: register('get'),
    post: register('post'),
    put: register('put'),
    patch: register('patch'),
    delete: register('delete'),
  };
};

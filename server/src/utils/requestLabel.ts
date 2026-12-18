import type { Request } from 'express';

// Use the registered Express route pattern. The matched URL contains request data.
export const requestLabel = (request?: Pick<Request, 'method' | 'route'>) => {
  const route: unknown = request?.route?.path;
  const path = typeof route === 'string' && /^\/[A-Za-z0-9_/:.-]{0,197}$/.test(route) ? route : 'unmatched route';
  const method = request?.method;

  return method && /^[A-Z]{3,8}$/.test(method) ? `${method} ${path}` : path;
};

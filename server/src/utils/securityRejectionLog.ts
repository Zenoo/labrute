import type { Request } from 'express';
import { DISCORD } from '../context.js';
import { createAlertLimiter } from './alertLimiter.js';
import { requestLabel } from './requestLabel.js';

const sampleRejection = createAlertLimiter(20, 4);

/** Sampling affects telemetry only, never authentication or enforcement. */
export const logSecurityRejection = (
  userId: string,
  kind: 'unrecognized-fingerprint' | 'headers-tampering',
  request: Pick<Request, 'method' | 'route'>,
) => {
  const release = sampleRejection(`${kind}:${userId}`);

  if (!release) {
    return;
  }

  try {
    void DISCORD().logObject({ endpoint: requestLabel(request) }, kind === 'headers-tampering'
      ? 'Headers tampering detected' : 'Unrecognized fingerprint detected')
      .catch(() => { /* Logging failures must not affect request handling. */ })
      .finally(release);
  } catch {
    release();
  }
};

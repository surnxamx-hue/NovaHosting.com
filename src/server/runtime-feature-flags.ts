import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { getRuntimeVariable } from './d1-runtime';

export type RuntimeFeatureFlag =
  | 'PAYMENTS_ENABLED'
  | 'DNS_PROVISIONING_ENABLED'
  | 'HOSTING_PROVISIONING_ENABLED'
  | 'NODE_AGENT_ENABLED';

/**
 * A feature is enabled only by the exact, case-sensitive string "true".
 * Missing values, booleans, whitespace, and every other string are disabled.
 */
export function isRuntimeFeatureEnabled(flag: RuntimeFeatureFlag): boolean {
  return getRuntimeVariable(flag) === 'true';
}

/** Return a 503 before route handlers can access the database or external services. */
export function requireRuntimeFeature(
  flag: RuntimeFeatureFlag,
  message: string,
): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (!isRuntimeFeatureEnabled(flag)) {
      res.status(503).json({
        error: message,
        code: 'FEATURE_DISABLED',
        feature: flag,
      });
      return;
    }
    next();
  };
}

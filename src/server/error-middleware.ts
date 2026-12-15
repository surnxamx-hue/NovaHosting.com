import type { ErrorRequestHandler } from 'express';

/**
 * Shared API error handler used by the Worker and API integration tests.
 * Never log error messages, stacks, or error objects because they may contain secrets.
 */
export const apiErrorMiddleware: ErrorRequestHandler = (error, _req, res, next) => {
  const rawName = error instanceof Error ? error.name : 'UnknownError';
  const name = /^[A-Za-z0-9_]{1,64}$/.test(rawName) ? rawName : 'UnknownError';
  console.error(`[api] unhandled error: ${name}`);

  if (res.headersSent) {
    next(error);
    return;
  }

  res.status(500).json({ error: 'Internal server error.' });
};

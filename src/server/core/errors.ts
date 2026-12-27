export const ERROR_STATUS = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  stale: 409,
  invalid: 422,
  rate_limited: 429,
  internal: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** An error whose message is safe to show to the person using the app. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Turns what the database refuses into a message the person can act on. Null when it is something else. */
export function databaseError(err: unknown): AppError | null {
  const { code, cause } = (err ?? {}) as { code?: unknown; cause?: { code?: unknown } };
  const state = String(cause?.code ?? code ?? '');
  // Characters or numbers the database cannot hold.
  if (/^22[0-9A-Z]{3}$/.test(state)) return new AppError('invalid', 'Something entered here cannot be saved. Check for unusual characters or dates.');
  if (['23505', '40001', '40P01'].includes(state)) return new AppError('stale', 'Someone else was saving at the same time. Please try again.');
  return null;
}

export const errorBody = (code: ErrorCode, message: string, fields?: Record<string, string>) => ({
  error: { code, message, ...(fields ? { fields } : {}) },
});

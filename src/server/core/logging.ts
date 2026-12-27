import type { FastifyRequest, FastifyServerOptions } from 'fastify';

/** After these comes a token that lets its holder in. */
const PRIVATE = /\/(invites?|portals?|shared?|shares|quotes?|reset-password)\/[^/?#]+/g;

/** Only the path, without tokens. What is searched for is nobody's business either. */
export const loggedPath = (url: string): string => url.replace(/[?#].*$/s, '').replace(PRIVATE, '/$1/…').slice(0, 300);

/** On a live server each request becomes one line that a web host can search. Never cookies, keys or contents. */
export function loggerOptions(): FastifyServerOptions['logger'] {
  // On one's own computer nobody reads them, and they would hide the emails shown there.
  if (process.env.NODE_ENV !== 'production' || !process.env.DATABASE_URL) return false;
  return {
    level: 'info',
    serializers: {
      req: (req: FastifyRequest) => ({ method: req.method, path: loggedPath(req.url), from: req.ip }),
      res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
      err: (err: unknown) => describe(err) as never,
    },
  };
}

/** The database repeats the values of a failed query in its message. Those can be private, so they are left out. */
export function describe(err: unknown): { type: string; message: string; stack: string; code?: string; cause?: ReturnType<typeof describe> } {
  if (!(err instanceof Error)) return { type: typeof err, message: 'Something that is not an error was thrown.', stack: '' };
  const { query, cause, code } = err as Error & { query?: unknown; code?: unknown };
  const message = typeof query === 'string' ? `Failed query: ${query.slice(0, 500)}` : err.message.slice(0, 1000);
  const stack = (err.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 15).join('\n');
  return { type: err.name, message, stack, ...(typeof code === 'string' ? { code } : {}), ...(cause instanceof Error && cause !== err ? { cause: describe(cause) } : {}) };
}
export function report(what: string, err: unknown): void {
  const { type, message, stack, code, cause } = describe(err);
  console.error(`${what} ${type}${code ? ` ${code}` : ''}: ${message}${cause ? ` (${cause.code ? `${cause.code}: ` : ''}${cause.message})` : ''}\n${stack}`);
}

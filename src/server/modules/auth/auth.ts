import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { queueEmail } from '../../core/outbox';
import type { Db } from '../../db/client';
import { accounts, sessions, users, verifications } from '../../db/schema/auth';

export function createAuth(opts: { db: Db; baseUrl: string; secret: string }) {
  return betterAuth({
    baseURL: opts.baseUrl,
    basePath: '/api/auth',
    secret: opts.secret,
    trustedOrigins: [opts.baseUrl],
    telemetry: { enabled: false },
    logger: { disabled: true },
    // Attempts are limited in routes.ts, where the limits can be tested.
    rateLimit: { enabled: false },
    advanced: { database: { generateId: () => crypto.randomUUID() } },
    database: drizzleAdapter(opts.db, {
      provider: 'pg',
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, token }) =>
        queueEmail(opts, {
          to: user.email,
          subject: 'Set your password',
          text: `Use this link to set your password. It works once and expires in one hour.\n\n${opts.baseUrl}/set-password?token=${token}\n\nIf you did not ask for this, you can ignore this email.`,
          sensitive: true,
        }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

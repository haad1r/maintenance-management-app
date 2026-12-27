import type { FastifyInstance } from 'fastify';

/** What every answer says about how a browser may treat it. Files set a stricter policy of their own. */
export function securityHeaders(app: FastifyInstance, baseUrl: string): void {
  const secure = baseUrl.startsWith('https:');
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    // Widths of bars, positions of menus and the like are set on the elements themselves.
    "style-src 'self' 'unsafe-inline'",
    // Pictures chosen but not sent yet, signatures and QR codes.
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(secure ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
  app.addHook('onRequest', async (_req, reply) => {
    reply.headers({
      'content-security-policy': policy,
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      // Some addresses hold a private link, so other websites never learn them.
      'referrer-policy': 'same-origin',
      'permissions-policy': 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()',
      'cross-origin-opener-policy': 'same-origin',
      ...(secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
  });
}

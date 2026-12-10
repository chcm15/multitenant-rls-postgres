import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

// Demo token: base64url(JSON payload) + "." + base64url(HMAC-SHA256(payload)).
// It carries only the tenant id and an expiry. Enough to show that the tenant
// comes from something the server signed, not from a value the client picks.

const payloadSchema = z.object({
  tid: z.uuid(),
  exp: z.number().int(),
});

export type TokenPayload = z.infer<typeof payloadSchema>;

export function signToken(tenantId: string, secret: string, ttlSeconds = 3600, now = Date.now()): string {
  const payload: TokenPayload = { tid: tenantId, exp: Math.floor(now / 1000) + ttlSeconds };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(body, secret).toString('base64url')}`;
}

/** Returns the payload when signature and expiry are valid, otherwise null. */
export function verifyToken(token: string, secret: string, now = Date.now()): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body = '', signature = ''] = parts;

  const expected = hmac(body, secret);
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const parsed = payloadSchema.safeParse(json);
  if (!parsed.success) return null;
  if (parsed.data.exp * 1000 <= now) return null;
  return parsed.data;
}

/** Reads "Authorization: Bearer <token>" and returns the tenant id, or null. */
export function tenantFromAuthorization(header: string | undefined, secret: string): string | null {
  const match = /^Bearer ([\w-]+\.[\w-]+)$/.exec(header ?? '');
  if (!match?.[1]) return null;
  return verifyToken(match[1], secret)?.tid ?? null;
}

function hmac(body: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(body).digest();
}

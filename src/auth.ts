import { createHmac, timingSafeEqual } from 'node:crypto';
import type * as http from 'node:http';
import type { AuthIdentity, ResolvedGridConfig } from './types.js';

interface JwtPayload {
  sub?: string;
  exp?: number;
  nbf?: number;
  maxSessions?: number;
  rateLimitPerMin?: number;
  [key: string]: unknown;
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function constantTimeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Verifies an HS256 JWT using Node's built-in crypto module (zero external dependencies).
 */
export function verifyJwtHs256(
  token: string,
  secret: string,
  nowSec = Date.now() / 1000
): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; typ?: string };
  let payload: JwtPayload;

  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf-8')) as { alg?: string };
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf-8')) as JwtPayload;
  } catch {
    return null;
  }

  if (header.alg !== 'HS256') return null;

  const expectedSig = createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  if (!constantTimeMatch(sigB64, expectedSig)) return null;

  if (typeof payload.nbf === 'number' && nowSec < payload.nbf) return null;
  if (typeof payload.exp === 'number' && nowSec >= payload.exp) return null;

  return payload;
}

/** Helper to sign HS256 JWTs (useful in tests and CLI token generation). */
export function signJwtHs256(payload: JwtPayload, secret: string): string {
  const encode = (obj: object) =>
    Buffer.from(JSON.stringify(obj))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const headerB64 = encode({ alg: 'HS256', typ: 'JWT' });
  const payloadB64 = encode(payload);
  const sig = createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${headerB64}.${payloadB64}.${sig}`;
}

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

/**
 * In-memory token-bucket rate limiter keyed by tenant/API key ID.
 */
export class TokenBucketRateLimiter {
  private buckets = new Map<string, Bucket>();

  public consume(
    key: string,
    limitPerMin: number,
    nowMs = Date.now()
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    if (limitPerMin <= 0) {
      return { allowed: true, remaining: Number.POSITIVE_INFINITY, retryAfterSeconds: 0 };
    }

    const refillRatePerMs = limitPerMin / 60_000;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { tokens: limitPerMin, lastRefillMs: nowMs };
      this.buckets.set(key, bucket);
    } else {
      const elapsed = Math.max(0, nowMs - bucket.lastRefillMs);
      bucket.tokens = Math.min(limitPerMin, bucket.tokens + elapsed * refillRatePerMs);
      bucket.lastRefillMs = nowMs;
    }

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterSeconds: 0 };
    }

    const msUntilOneToken = Math.ceil((1 - bucket.tokens) / refillRatePerMs);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(msUntilOneToken / 1000)),
    };
  }
}

export function extractBearerToken(
  headers: http.IncomingHttpHeaders,
  queryToken?: string | null
): string {
  const authHeader = headers['authorization'] || headers['x-api-key'];
  const raw = typeof authHeader === 'string' ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
  return raw || (queryToken ?? '');
}

export function hasAuthConfigured(
  config: Pick<ResolvedGridConfig, 'apiKey' | 'apiKeys' | 'jwtSecret'>
): boolean {
  return Boolean(config.apiKey || config.apiKeys.length > 0 || config.jwtSecret);
}

/**
 * Authenticates an incoming HTTP or WebSocket request against configured
 * API keys (single or multi-tenant) and/or HS256 JWT secret.
 */
export function authenticateToken(
  token: string,
  config: Pick<ResolvedGridConfig, 'apiKey' | 'apiKeys' | 'jwtSecret' | 'rateLimitPerMin'>
): AuthIdentity | null {
  if (!hasAuthConfigured(config)) {
    return {
      tenantId: 'public',
      method: 'public',
      rateLimitPerMin: config.rateLimitPerMin || undefined,
    };
  }

  if (!token) return null;

  if (config.apiKey && constantTimeMatch(token, config.apiKey)) {
    return {
      tenantId: 'default',
      method: 'api-key',
      rateLimitPerMin: config.rateLimitPerMin || undefined,
    };
  }

  for (const entry of config.apiKeys) {
    if (constantTimeMatch(token, entry.key)) {
      return {
        tenantId: entry.name || `key:${entry.key.slice(0, 6)}`,
        method: 'api-key',
        maxSessions: entry.maxSessions,
        rateLimitPerMin: entry.rateLimitPerMin ?? (config.rateLimitPerMin || undefined),
      };
    }
  }

  if (config.jwtSecret) {
    const payload = verifyJwtHs256(token, config.jwtSecret);
    if (payload) {
      return {
        tenantId: typeof payload.sub === 'string' && payload.sub ? payload.sub : 'jwt-user',
        method: 'jwt',
        maxSessions:
          typeof payload.maxSessions === 'number' && payload.maxSessions > 0
            ? payload.maxSessions
            : undefined,
        rateLimitPerMin:
          typeof payload.rateLimitPerMin === 'number' && payload.rateLimitPerMin >= 0
            ? payload.rateLimitPerMin
            : config.rateLimitPerMin || undefined,
      };
    }
  }

  return null;
}

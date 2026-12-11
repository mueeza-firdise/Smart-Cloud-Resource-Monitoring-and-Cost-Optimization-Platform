import type {NextFunction, Request, Response} from 'express';
import type {AuthRequest} from '../src/middleware/auth.ts';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('X-Download-Options', 'noopen');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  );

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }

  next();
}

export function enforceSameOriginApiPolicy(req: Request, res: Response, next: NextFunction) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const originHeader = req.headers.origin;
  if (!originHeader || originHeader === 'null') {
    next();
    return;
  }

  let originHost = '';
  try {
    originHost = new URL(originHeader).host.toLowerCase();
  } catch {
    res.status(403).json({error: 'Forbidden: Malformed request origin.'});
    return;
  }

  const allowedHosts = new Set<string>();
  const forwardedHost = req.headers['x-forwarded-host'];
  const hostHeader = typeof forwardedHost === 'string'
    ? forwardedHost.split(',')[0]?.trim().toLowerCase()
    : req.headers.host?.toLowerCase();

  if (hostHeader) {
    allowedHosts.add(hostHeader);
  }
  if (process.env.APP_URL) {
    try {
      allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }

  if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
    res.status(403).json({error: 'Forbidden: Cross-origin write blocked.'});
    return;
  }

  next();
}

function stripDangerousKeys(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1));
  }
  const cleanObj: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    cleanObj[key] = stripDangerousKeys(val, depth + 1);
  }
  return cleanObj;
}

export function sanitizeBodyMiddleware(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === 'object') {
    req.body = stripDangerousKeys(req.body);
  }
  next();
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  keyBy?: 'ip' | 'userOrIp';
}) {
  const buckets = new Map<string, {count: number; resetAt: number}>();
  const MAX_TRACKED_KEYS = 5000;

  return (req: AuthRequest, res: Response, next: NextFunction) => {
    const now = Date.now();
    const subject =
      options.keyBy === 'userOrIp' && req.dbUser?.uid
        ? `u:${req.dbUser.uid}`
        : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const key = `${options.keyPrefix}:${subject}`;

    if (buckets.size > MAX_TRACKED_KEYS) {
      for (const [k, entry] of buckets.entries()) {
        if (entry.resetAt <= now) {
          buckets.delete(k);
        }
      }
      if (buckets.size > MAX_TRACKED_KEYS) {
        buckets.clear();
      }
    }

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, {count: 1, resetAt: now + options.windowMs});
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - 1)));
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.status(429).json({
        error: `Too many requests. Please retry after ${retryAfterSec} seconds.`,
      });
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, options.maxRequests - existing.count)),
    );
    next();
  };
}

export function normalizeSessionId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') {
    return 'default';
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!SESSION_ID_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function apiErrorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.path.startsWith('/api/')) {
    next(err);
    return;
  }
  const errObj = err as {type?: string; status?: number; message?: string};
  if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
    res.status(413).json({error: 'Request payload exceeds allowed size limit.'});
    return;
  }
  if (err instanceof SyntaxError && errObj?.status === 400) {
    res.status(400).json({error: 'Invalid JSON request body.'});
    return;
  }
  console.error('Unhandled API middleware error:', errObj?.message || err);
  res.status(500).json({error: 'Internal server error.'});
}

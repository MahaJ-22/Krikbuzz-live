import type { Request, RequestHandler } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix?: string;
  message?: string;
  now?: () => number;
  maxEntries?: number;
  keyGenerator?: (req: Request) => string;
}

interface BucketEntry {
  timestamps: number[];
}

const DEFAULT_MAX_ENTRIES = 10_000;

/**
 * In-memory rolling-window rate limiter with bounded storage and standard headers.
 * Uses req.ip, so Express `trust proxy` must be configured safely (hop count, not blanket true).
 */
export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const windowMs = options.windowMs;
  const max = options.max;
  const keyPrefix = options.keyPrefix ?? 'rl';
  const message = options.message ?? 'Too many requests. Please try again later.';
  const now = options.now ?? (() => Date.now());
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const keyGenerator =
    options.keyGenerator ?? ((req: Request) => req.ip || req.socket.remoteAddress || 'unknown');

  const buckets = new Map<string, BucketEntry>();
  let callsSinceCleanup = 0;

  function pruneExpired(cutoff: number) {
    for (const [key, entry] of buckets.entries()) {
      const fresh = entry.timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        buckets.delete(key);
      } else {
        entry.timestamps = fresh;
      }
    }
  }

  return (req, res, next) => {
    const currentTime = now();
    const cutoff = currentTime - windowMs;

    callsSinceCleanup += 1;
    if (callsSinceCleanup >= 256 || buckets.size > maxEntries) {
      pruneExpired(cutoff);
      callsSinceCleanup = 0;
    }

    const key = `${keyPrefix}:${keyGenerator(req)}`;
    const existing = buckets.get(key);
    const activeTimestamps = existing
      ? existing.timestamps.filter((ts) => ts > cutoff)
      : [];

    if (activeTimestamps.length >= max) {
      const oldestInWindow = activeTimestamps[0] ?? currentTime;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestInWindow + windowMs - currentTime) / 1000),
      );
      buckets.set(key, { timestamps: activeTimestamps });
      res.setHeader('X-RateLimit-Limit', String(max));
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: message,
        retryAfterSeconds,
      });
      return;
    }

    activeTimestamps.push(currentTime);
    if (!buckets.has(key) && buckets.size >= maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) {
        buckets.delete(oldestKey);
      }
    }
    buckets.set(key, { timestamps: activeTimestamps });

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - activeTimestamps.length)));
    next();
  };
}

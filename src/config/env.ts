import { z } from 'zod';
import { validateJwtSecretValue } from './secrets.js';

export type TrustProxySetting = false | number;

/**
 * Safely parses TRUST_PROXY for Express behind reverse proxies such as Railway.
 * Accepts:
 * - "false" / "0" -> false (direct local connections)
 * - positive integer string (e.g. "1") -> trust exactly that many proxy hops
 * Rejects blanket "true" so clients cannot spoof X-Forwarded-For arbitrarily.
 */
export function parseTrustProxy(
  raw: string | undefined,
  nodeEnv: 'development' | 'test' | 'production',
): TrustProxySetting {
  if (raw === undefined || raw.trim() === '') {
    return nodeEnv === 'production' ? 1 : false;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  if (/^\d+$/.test(normalized)) {
    const hops = Number(normalized);
    if (Number.isInteger(hops) && hops >= 1 && hops <= 5) {
      return hops;
    }
  }
  throw new Error(
    'TRUST_PROXY must be "false", "0", or an integer hop count from 1 to 5 (blanket "true" is disallowed).',
  );
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    TRUST_PROXY: z.string().optional(),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    DIRECT_URL: z.string().min(1).optional(),
    JWT_SECRET: z.string().superRefine((value, ctx) => {
      const error = validateJwtSecretValue(value);
      if (error) {
        ctx.addIssue({ code: 'custom', message: error });
      }
    }),
    JWT_EXPIRES_IN: z.string().min(1).default('24h'),
    ENABLE_DEMO_SIMULATOR: z.string().optional(),
    DEMO_SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(250).max(3000).default(2500),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
    MODERATION_FAILURE_POLICY: z.enum(['fallback_local', 'fail_closed']).default('fallback_local'),
  })
  .transform((data) => {
    const rawEnable = data.ENABLE_DEMO_SIMULATOR?.trim().toLowerCase();
    const enableDemoSimulator =
      rawEnable === undefined || rawEnable === ''
        ? data.NODE_ENV !== 'test'
        : rawEnable === 'true' || rawEnable === '1';
    return {
      ...data,
      TRUST_PROXY_SETTING: parseTrustProxy(data.TRUST_PROXY, data.NODE_ENV),
      ENABLE_DEMO_SIMULATOR_FLAG: enableDemoSimulator,
    };
  });

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return parsed.data;
}

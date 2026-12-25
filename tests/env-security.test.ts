import { describe, expect, it } from 'vitest';
import { loadEnv, parseTrustProxy } from '../src/config/env.js';
import { validateSeedPasswordValue } from '../src/config/secrets.js';

const BASE_ENV = {
  NODE_ENV: 'production',
  PORT: '4000',
  CORS_ORIGIN: 'https://krikbuzz.live',
  DATABASE_URL: 'postgresql://user:pass@host/db?sslmode=require',
  JWT_SECRET: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
};

describe('Environment security validation', () => {
  it('accepts a strong 32+ character non-placeholder JWT_SECRET', () => {
    const env = loadEnv(BASE_ENV);
    expect(env.JWT_SECRET).toBe(BASE_ENV.JWT_SECRET);
    expect(env.TRUST_PROXY_SETTING).toBe(1);
  });

  it('rejects JWT_SECRET shorter than 32 characters', () => {
    expect(() =>
      loadEnv({
        ...BASE_ENV,
        JWT_SECRET: 'aB3!kL9#mN2$pQ5%rT8^vW1&xY4',
      }),
    ).toThrow(/at least 32 characters/i);
  });

  it.each([
    'replace-with-a-strong-random-secret',
    'replace-with-a-very-long-random-secret-key-99999',
    'change-me-to-something-secure-1234567890',
    'your-super-secret-jwt-key-goes-here-1234',
    'placeholder-secret-value-123456789012345',
    'insert-jwt-secret-here-12345678901234567',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'abababababababababababababababababababab',
    'test-only-jwt-secret-key-do-not-use-in-prod-123456',
  ])('rejects placeholder or weak JWT_SECRET: %s', (badSecret) => {
    expect(() =>
      loadEnv({
        ...BASE_ENV,
        JWT_SECRET: badSecret,
      }),
    ).toThrow(/placeholder|weak|at least 32/i);
  });

  it('parses TRUST_PROXY safely for Railway and local development', () => {
    expect(parseTrustProxy(undefined, 'production')).toBe(1);
    expect(parseTrustProxy(undefined, 'development')).toBe(false);
    expect(parseTrustProxy(undefined, 'test')).toBe(false);
    expect(parseTrustProxy('false', 'production')).toBe(false);
    expect(parseTrustProxy('0', 'production')).toBe(false);
    expect(parseTrustProxy('1', 'development')).toBe(1);
    expect(parseTrustProxy('2', 'production')).toBe(2);

    expect(() => parseTrustProxy('true', 'production')).toThrow(/blanket "true" is disallowed/i);
    expect(() => parseTrustProxy('-1', 'production')).toThrow(/TRUST_PROXY/i);
    expect(() => parseTrustProxy('10', 'production')).toThrow(/TRUST_PROXY/i);
    expect(() => parseTrustProxy('invalid', 'production')).toThrow(/TRUST_PROXY/i);
  });

  it('rejects placeholder or weak seed passwords', () => {
    expect(validateSeedPasswordValue('replace-with-strong-admin-password', 'ADMIN_PASSWORD', 12)).toMatch(
      /placeholder|weak/i,
    );
    expect(validateSeedPasswordValue('replace-with-strong-fan-password', 'DEMO_FAN_PASSWORD', 8)).toMatch(
      /placeholder|weak/i,
    );
    expect(validateSeedPasswordValue('short123!', 'ADMIN_PASSWORD', 12)).toMatch(/at least 12/i);
    expect(validateSeedPasswordValue('password123456', 'ADMIN_PASSWORD', 12)).toMatch(/placeholder|weak/i);
    expect(validateSeedPasswordValue('AdminSeedPassword!99', 'ADMIN_PASSWORD', 12)).toBeNull();
  });
});

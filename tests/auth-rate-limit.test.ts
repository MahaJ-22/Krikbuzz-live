import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createInMemoryMatchRepo,
  createInMemoryUserRepo,
  TEST_JWT_SECRET,
} from './helpers.js';

function createRateLimitTestApp(options?: {
  trustProxy?: false | number;
  signupMax?: number;
  loginMax?: number;
  windowMs?: number;
  now?: () => number;
}) {
  return createApp({
    userRepo: createInMemoryUserRepo(),
    matchRepo: createInMemoryMatchRepo(),
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresIn: '1h',
    corsOrigin: 'http://localhost:5173',
    trustProxy: options?.trustProxy ?? false,
    authRateLimit: {
      signupMax: options?.signupMax ?? 2,
      loginMax: options?.loginMax ?? 2,
      windowMs: options?.windowMs ?? 60_000,
      now: options?.now,
    },
  });
}

describe('Authentication rate limiting and safe proxy handling', () => {
  it('returns HTTP 429 on /api/auth/signup after exceeding limit and resets after window', async () => {
    let clock = 1_700_000_000_000;
    const app = createRateLimitTestApp({ signupMax: 2, windowMs: 60_000, now: () => clock });

    const r1 = await request(app).post('/api/auth/signup').send({
      email: 'one@example.com',
      password: 'ValidPassword!123',
      name: 'One',
    });
    expect(r1.status).toBe(201);
    expect(r1.headers['x-ratelimit-limit']).toBe('2');
    expect(r1.headers['x-ratelimit-remaining']).toBe('1');

    const r2 = await request(app).post('/api/auth/signup').send({
      email: 'two@example.com',
      password: 'ValidPassword!123',
      name: 'Two',
    });
    expect(r2.status).toBe(201);
    expect(r2.headers['x-ratelimit-remaining']).toBe('0');

    const r3 = await request(app).post('/api/auth/signup').send({
      email: 'three@example.com',
      password: 'ValidPassword!123',
      name: 'Three',
    });
    expect(r3.status).toBe(429);
    expect(r3.headers['x-ratelimit-remaining']).toBe('0');
    expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(r3.body).toMatchObject({
      error: expect.stringMatching(/too many signup attempts/i),
    });

    // Advance past rolling window; requests are permitted again.
    clock += 60_001;
    const r4 = await request(app).post('/api/auth/signup').send({
      email: 'four@example.com',
      password: 'ValidPassword!123',
      name: 'Four',
    });
    expect(r4.status).toBe(201);
  });

  it('enforces /api/auth/login rate limit independently from signup', async () => {
    const app = createRateLimitTestApp({ signupMax: 2, loginMax: 2, windowMs: 60_000 });

    const l1 = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'WrongPassword!1',
    });
    expect(l1.status).toBe(401);

    const l2 = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'WrongPassword!1',
    });
    expect(l2.status).toBe(401);

    const l3 = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'WrongPassword!1',
    });
    expect(l3.status).toBe(429);
    expect(l3.body).toMatchObject({
      error: expect.stringMatching(/too many login attempts/i),
    });

    // Signup bucket is independent and still allows requests.
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'fresh@example.com',
      password: 'ValidPassword!123',
      name: 'Fresh',
    });
    expect(signup.status).toBe(201);
  });

  it('prevents X-Forwarded-For spoofing when trustProxy is set to 1 hop (Railway)', async () => {
    const app = createRateLimitTestApp({ trustProxy: 1, loginMax: 2, windowMs: 60_000 });

    // Attacker rotates leftmost spoofed IP, but trusted proxy appended real client IP 198.51.100.1.
    const r1 = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.10, 198.51.100.1')
      .send({ email: 'a@example.com', password: 'WrongPassword!1' });
    const r2 = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.11, 198.51.100.1')
      .send({ email: 'a@example.com', password: 'WrongPassword!1' });
    const r3 = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.12, 198.51.100.1')
      .send({ email: 'a@example.com', password: 'WrongPassword!1' });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);

    // Different real client IP behind the proxy has its own bucket.
    const otherClient = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '198.51.100.2')
      .send({ email: 'a@example.com', password: 'WrongPassword!1' });
    expect(otherClient.status).toBe(401);
  });
});

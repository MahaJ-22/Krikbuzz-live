import 'dotenv/config';
import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createPrismaMatchRepository,
  createPrismaUserRepository,
} from '../src/lib/repositories.js';

function isUsableUrl(url: string | undefined): url is string {
  return Boolean(
    url &&
      !url.includes('USER:PASSWORD') &&
      !url.includes('TEST-BRANCH-HOST') &&
      !url.includes('placeholder'),
  );
}

const rawTestUrl = process.env.TEST_DATABASE_URL?.trim();
const rawDbUrl = process.env.DATABASE_URL?.trim();
const dbUrl = isUsableUrl(rawTestUrl) ? rawTestUrl : isUsableUrl(rawDbUrl) ? rawDbUrl : undefined;
const jwtSecret = process.env.JWT_SECRET?.trim();
const adminEmail = process.env.ADMIN_EMAIL?.trim();
const adminPassword = process.env.ADMIN_PASSWORD;
const fanEmail = process.env.DEMO_FAN_EMAIL?.trim();
const fanPassword = process.env.DEMO_FAN_PASSWORD;

const canRunDbTests = Boolean(
  dbUrl &&
    jwtSecret &&
    jwtSecret.length >= 32 &&
    adminEmail &&
    adminPassword &&
    fanEmail &&
    fanPassword,
);

describe.skipIf(!canRunDbTests)('Database-backed integration tests', () => {
  let prisma: PrismaClient;
  let app: ReturnType<typeof createApp>;
  const tempEmail = `itest-${crypto.randomUUID()}@example.com`;
  const tempPassword = `TempPass!${crypto.randomBytes(8).toString('hex')}`;

  beforeAll(() => {
    prisma = new PrismaClient({
      datasources: { db: { url: dbUrl } },
    });
    app = createApp({
      userRepo: createPrismaUserRepository(prisma),
      matchRepo: createPrismaMatchRepository(prisma),
      jwtSecret: jwtSecret!,
      jwtExpiresIn: '1h',
      corsOrigin: 'http://localhost:5173',
      trustProxy: false,
      authRateLimit: {
        signupMax: 20,
        loginMax: 20,
        windowMs: 60_000,
      },
    });
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { email: tempEmail.toLowerCase() } });
    await prisma.$disconnect();
  });

  it('reads seeded demo match and fictional teams from PostgreSQL', async () => {
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    const demo = res.body.matches.find((m: { id: string }) => m.id === 'demo');
    expect(demo).toBeDefined();
    expect(demo).toMatchObject({
      id: 'demo',
      title: 'Coastal Mariners vs Deccan Strikers',
      homeTeam: { shortName: 'MAR' },
      awayTeam: { shortName: 'DEC' },
    });
  });

  it('authenticates seeded admin and authorizes admin-only simulate stub', async () => {
    const login = await request(app).post('/api/auth/login').send({
      email: adminEmail,
      password: adminPassword,
    });

    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('admin');
    expect(login.body.user).not.toHaveProperty('passwordHash');

    const sim = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${login.body.token}`);
    expect(sim.status).toBe(501);
  });

  it('authenticates seeded fan and denies admin-only simulate endpoint with 403', async () => {
    const login = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: fanPassword,
    });

    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('fan');
    expect(login.body.user).not.toHaveProperty('passwordHash');

    const sim = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${login.body.token}`);
    expect(sim.status).toBe(403);
  });

  it('enforces signup role stripping and unique email constraint in PostgreSQL', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: tempEmail.toUpperCase(),
      password: tempPassword,
      name: 'Integration Test Fan',
      role: 'admin',
    });

    expect(signup.status).toBe(201);
    expect(signup.body.user).toMatchObject({
      email: tempEmail.toLowerCase(),
      role: 'fan',
    });
    expect(signup.body.user).not.toHaveProperty('passwordHash');

    const duplicate = await request(app).post('/api/auth/signup').send({
      email: tempEmail,
      password: tempPassword,
      name: 'Duplicate',
    });
    expect(duplicate.status).toBe(409);

    const login = await request(app).post('/api/auth/login').send({
      email: tempEmail,
      password: tempPassword,
    });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('fan');
  });

  it('enforces composite MatchPlayer foreign key constraints on Ball inserts', async () => {
    await expect(
      prisma.ball.create({
        data: {
          matchId: 'demo',
          seq: 999999,
          loopNumber: 0,
          innings: 1,
          over: 1,
          ballInOver: 1,
          legal: true,
          runsBat: 0,
          extrasType: 'none',
          extrasRuns: 0,
          totalRuns: 0,
          wicket: false,
          strikerId: 'non-existent-player',
          nonStrikerId: 'mar-02',
          bowlerId: 'dec-01',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2003' });
  });
});

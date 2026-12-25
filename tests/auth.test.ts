import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { signAccessToken } from '../src/lib/auth.js';
import { createTestContext, TEST_JWT_SECRET } from './helpers.js';

describe('Auth & RBAC endpoints', () => {
  it('signs up a fan user, returns token + public user without passwordHash', async () => {
    const { app, userRepo } = createTestContext();
    const res = await request(app).post('/api/auth/signup').send({
      email: 'FanOne@Example.com',
      password: 'StrongPassword!123',
      name: 'Fan One',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'fanone@example.com',
      name: 'Fan One',
      role: 'fan',
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');
    expect(userRepo.users).toHaveLength(1);
    expect(userRepo.users[0]?.passwordHash).not.toBe('StrongPassword!123');
  });

  it('prevents self-assignment of admin role on signup', async () => {
    const { app, userRepo } = createTestContext();
    const res = await request(app).post('/api/auth/signup').send({
      email: 'sneaky@example.com',
      password: 'StrongPassword!123',
      name: 'Sneaky User',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
    expect(userRepo.users[0]?.role).toBe('fan');
  });

  it('rejects duplicate email signup with 409', async () => {
    const { app } = createTestContext();
    const payload = {
      email: 'dup@example.com',
      password: 'StrongPassword!123',
      name: 'First',
    };

    const first = await request(app).post('/api/auth/signup').send(payload);
    const second = await request(app).post('/api/auth/signup').send({
      ...payload,
      email: 'DUP@EXAMPLE.COM',
      name: 'Second',
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(409);
  });

  it('validates signup payload and returns 400 for invalid input', async () => {
    const { app } = createTestContext();
    const res = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: 'short',
      name: '',
    });

    expect(res.status).toBe(400);
    expect(Array.isArray(res.body.details)).toBe(true);
  });

  it('returns 400 on malformed JSON body', async () => {
    const { app } = createTestContext();
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{invalid json');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid JSON request body.' });
  });

  it('logs in valid user and rejects wrong password or unknown email with 401', async () => {
    const { app, seedUser } = createTestContext();
    await seedUser({
      email: 'user@example.com',
      password: 'CorrectPassword!1',
      name: 'Regular Fan',
      role: 'fan',
    });

    const ok = await request(app).post('/api/auth/login').send({
      email: 'USER@example.com',
      password: 'CorrectPassword!1',
    });
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
    expect(ok.body.user.role).toBe('fan');
    expect(ok.body.user).not.toHaveProperty('passwordHash');

    const badPassword = await request(app).post('/api/auth/login').send({
      email: 'user@example.com',
      password: 'WrongPassword',
    });
    expect(badPassword.status).toBe(401);

    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'CorrectPassword!1',
    });
    expect(unknownEmail.status).toBe(401);
  });

  it('returns 401 for missing, malformed, or invalid bearer token on simulate endpoint', async () => {
    const { app } = createTestContext();

    const noHeader = await request(app).post('/api/matches/demo/simulate');
    expect(noHeader.status).toBe(401);

    const wrongScheme = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', 'Basic abcdef');
    expect(wrongScheme.status).toBe(401);

    const wrongSecretToken = signAccessToken({ id: 'u1', role: 'admin' }, 'different-secret-key-999999', '1h');
    const badSig = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${wrongSecretToken}`);
    expect(badSig.status).toBe(401);

    const unknownUserToken = signAccessToken({ id: 'ghost-user', role: 'admin' }, TEST_JWT_SECRET, '1h');
    const ghost = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${unknownUserToken}`);
    expect(ghost.status).toBe(401);
  });

  it('denies fan role with 403 even if token claims admin role', async () => {
    const { app, seedUser } = createTestContext();
    const { user, token } = await seedUser({
      email: 'fan@example.com',
      password: 'FanPassword!123',
      name: 'Fan',
      role: 'fan',
    });

    const fanRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${token}`);
    expect(fanRes.status).toBe(403);

    // Token claims admin, but server-side user record is still 'fan'.
    const staleElevatedToken = signAccessToken({ id: user.id, role: 'admin' }, TEST_JWT_SECRET, '1h');
    const staleRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${staleElevatedToken}`);
    expect(staleRes.status).toBe(403);
  });

  it('authorizes admin user and returns temporary 501 stub on simulate endpoint', async () => {
    const { app, seedUser } = createTestContext();
    const { token } = await seedUser({
      email: 'admin@example.com',
      password: 'AdminPassword!123',
      name: 'Admin',
      role: 'admin',
    });

    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(501);
    expect(res.body).toMatchObject({
      error: 'Not Implemented',
      matchId: 'demo',
    });
  });
});

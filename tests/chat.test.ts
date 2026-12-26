import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createGeminiModerationService,
  ModerationUnavailableError,
  type ModerationService,
} from '../src/lib/aiModeration.js';
import { signAccessToken } from '../src/lib/auth.js';
import {
  createPrismaChatService,
  type ChatService,
  type PublicChatMessage,
} from '../src/lib/chat.js';
import {
  createPrismaMatchRepository,
  createPrismaUserRepository,
} from '../src/lib/repositories.js';
import { attachWsHub } from '../src/lib/wsHub.js';
import {
  createInMemoryMatchRepo,
  createInMemoryUserRepo,
  createSampleDemoMatch,
  TEST_JWT_SECRET,
} from './helpers.js';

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

function mockGeminiResponse(payload: unknown, status = 200): typeof fetch {
  return (async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
}

describe('AI Moderation & Chat Rate Limiting', () => {
  it('approves normal cricket banter and blocks abusive text via Gemini response and local filter', async () => {
    const allowSvc = createGeminiModerationService({
      apiKey: 'unit-mock-gemini-key-1234567890',
      fetchImpl: mockGeminiResponse({
        candidates: [{ content: { parts: [{ text: '{"decision":"allow","reason":"friendly"}' }] } }],
      }),
    });
    expect(await allowSvc.moderate('What a cover drive!')).toEqual({
      status: 'approved',
      reason: null,
    });

    const blockSvc = createGeminiModerationService({
      apiKey: 'unit-mock-gemini-key-1234567890',
      fetchImpl: mockGeminiResponse({
        candidates: [{ content: { parts: [{ text: '{"decision":"block","reason":"harassment"}' }] } }],
      }),
    });
    expect(await blockSvc.moderate('You are terrible, get lost forever')).toEqual({
      status: 'blocked',
      reason: 'harassment',
    });

    // Local filter blocks severe abuse even before calling Gemini.
    let fetchCalled = false;
    const localCheckSvc = createGeminiModerationService({
      apiKey: 'unit-mock-gemini-key-1234567890',
      fetchImpl: (async () => {
        fetchCalled = true;
        throw new Error('Should not be called');
      }) as unknown as typeof fetch,
    });
    const localDecision = await localCheckSvc.moderate('kill yourself');
    expect(localDecision.status).toBe('blocked');
    expect(fetchCalled).toBe(false);
  });

  it('handles Gemini outages safely under fallback_local and fail_closed policies', async () => {
    const failingFetch = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const fallbackSvc = createGeminiModerationService({
      apiKey: 'unit-mock-gemini-key-1234567890',
      failurePolicy: 'fallback_local',
      fetchImpl: failingFetch,
    });
    expect((await fallbackSvc.moderate('Great bowling spell!')).status).toBe('fallback_allowed');
    expect((await fallbackSvc.moderate('kill yourself')).status).toBe('blocked');

    const failClosedSvc = createGeminiModerationService({
      apiKey: 'unit-mock-gemini-key-1234567890',
      failurePolicy: 'fail_closed',
      fetchImpl: failingFetch,
    });
    await expect(failClosedSvc.moderate('Great bowling spell!')).rejects.toBeInstanceOf(
      ModerationUnavailableError,
    );

    // HTTP 500 and invalid JSON also follow failurePolicy cleanly.
    const badJsonSvc = createGeminiModerationService({
      apiKey: 'unit-mock-gemini-key-1234567890',
      failurePolicy: 'fallback_local',
      fetchImpl: mockGeminiResponse({
        candidates: [{ content: { parts: [{ text: 'not valid json' }] } }],
      }),
    });
    expect((await badJsonSvc.moderate('Go Mariners!')).status).toBe('fallback_allowed');
  });

  it('enforces auth, per-user 5/10s rolling rate limit (429), and returns 503 when fail_closed', async () => {
    let clock = 1_700_000_000_000;
    const userRepo = createInMemoryUserRepo();
    const matchRepo = createInMemoryMatchRepo([createSampleDemoMatch()]);
    const userA = await userRepo.create({
      email: 'chat-a@example.com',
      passwordHash: 'hash',
      name: 'Chat A',
      role: 'fan',
    });
    const userB = await userRepo.create({
      email: 'chat-b@example.com',
      passwordHash: 'hash',
      name: 'Chat B',
      role: 'fan',
    });
    const tokenA = signAccessToken(userA, TEST_JWT_SECRET, '1h');
    const tokenB = signAccessToken(userB, TEST_JWT_SECRET, '1h');

    let failMode = false;
    const chatService: ChatService = {
      async postMessage({ matchId, userId, userName, text }) {
        if (failMode) {
          throw new ModerationUnavailableError();
        }
        return {
          id: crypto.randomUUID(),
          matchId,
          userId,
          userName,
          text,
          moderationStatus: 'approved',
          createdAt: new Date(clock),
        };
      },
    };

    const app = createApp({
      userRepo,
      matchRepo,
      chatService,
      chatRateLimit: { max: 5, windowMs: 10_000, now: () => clock },
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
      corsOrigin: 'http://localhost:5173',
    });

    // Unauthenticated rejected with 401.
    const unauth = await request(app).post('/api/matches/demo/chat').send({ text: 'hello' });
    expect(unauth.status).toBe(401);

    // 5 messages in rolling 10s succeed; 6th returns 429.
    for (let i = 1; i <= 5; i += 1) {
      const ok = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ text: `Cheer ${i}` });
      expect(ok.status).toBe(201);
      clock += 500;
    }
    const sixth = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: 'Cheer 6' });
    expect(sixth.status).toBe(429);

    // Independent per-user bucket: user B still allowed.
    const otherUser = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ text: 'Nice shot!' });
    expect(otherUser.status).toBe(201);

    // Window expiry unlocks user A again; fail_closed surfaces 503.
    clock += 10_001;
    failMode = true;
    const unavailable = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: 'Any update?' });
    expect(unavailable.status).toBe(503);
  });
});

describe.skipIf(!dbUrl)('Chat persistence, moderation 422, and WS broadcast integration (Neon test branch)', () => {
  let prisma: PrismaClient;
  let server: http.Server;
  let hub: ReturnType<typeof attachWsHub>;
  let app: ReturnType<typeof createApp>;
  let wsUrl = '';
  const tempMatchId = `itest-chat-${crypto.randomUUID().slice(0, 8)}`;
  const userEmail = `chat-it-${crypto.randomUUID().slice(0, 8)}@example.com`;
  let userId = '';
  let token = '';

  const moderation: ModerationService = {
    async moderate(text) {
      if (/abusive/i.test(text)) {
        return { status: 'blocked', reason: 'Abusive text blocked.' };
      }
      if (/outage/i.test(text)) {
        return { status: 'fallback_allowed', reason: 'Gemini unavailable; passed local filter.' };
      }
      return { status: 'approved', reason: null };
    },
  };

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const matchRepo = createPrismaMatchRepository(prisma);
    const userRepo = createPrismaUserRepository(prisma);
    const user = await prisma.user.create({
      data: { email: userEmail, passwordHash: 'unused-hash', name: 'Stadium Fan', role: 'fan' },
    });
    userId = user.id;
    token = signAccessToken(user, TEST_JWT_SECRET, '1h');

    await prisma.match.create({
      data: {
        id: tempMatchId,
        title: 'Chat Integration Match',
        venue: 'Test Arena',
        oversPerInnings: 2,
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        battingTeamId: 'team-mar',
        bowlingTeamId: 'team-dec',
        status: 'live',
      },
    });

    const chatService = createPrismaChatService({
      prisma,
      moderationService: moderation,
      onChatCommitted(message: PublicChatMessage) {
        hub.publishChatMessage(message);
      },
    });

    app = createApp({
      userRepo,
      matchRepo,
      chatService,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
      corsOrigin: 'http://localhost:5173',
    });

    server = http.createServer(app);
    hub = attachWsHub({
      server,
      matchRepo,
      ballRepo: { async findBallsSince() { return []; } },
      path: '/ws',
      heartbeatIntervalMs: 60_000,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    wsUrl = `ws://127.0.0.1:${port}/ws?matchId=${tempMatchId}&since=0`;
  });

  afterAll(async () => {
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.chatMessage.deleteMany({ where: { matchId: tempMatchId } });
    await prisma.match.deleteMany({ where: { id: tempMatchId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('persists and broadcasts approved/fallback chat while never persisting or broadcasting 422 rejections', async () => {
    const ws = new WebSocket(wsUrl);
    const received: Array<{ type: string; message?: { text: string; moderationStatus: string } }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString());
        received.push(parsed);
        if (parsed.type === 'replay_complete') {
          resolve();
        }
      });
      ws.on('error', reject);
    });

    // 1. Abusive message -> HTTP 422, NOT persisted, NOT broadcast.
    const rejected = await request(app)
      .post(`/api/matches/${tempMatchId}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'this is abusive content' });
    expect(rejected.status).toBe(422);

    // 2. Approved message -> HTTP 201, persisted, broadcast.
    const approved = await request(app)
      .post(`/api/matches/${tempMatchId}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'What a thrilling match!' });
    expect(approved.status).toBe(201);
    expect(approved.body.message.moderationStatus).toBe('approved');

    // 3. Fallback message (AI outage) -> HTTP 201, persisted as fallback_allowed, broadcast.
    const fallback = await request(app)
      .post(`/api/matches/${tempMatchId}/chat`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Checking outage fallback policy' });
    expect(fallback.status).toBe(201);
    expect(fallback.body.message.moderationStatus).toBe('fallback_allowed');

    await new Promise((resolve) => setTimeout(resolve, 100));
    ws.close();

    const chatEvents = received.filter((e) => e.type === 'chat');
    expect(chatEvents.map((e) => e.message?.text)).toEqual([
      'What a thrilling match!',
      'Checking outage fallback policy',
    ]);

    const rows = await prisma.chatMessage.findMany({
      where: { matchId: tempMatchId },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.moderationStatus)).toEqual(['approved', 'fallback_allowed']);
    expect(rows.some((r) => /abusive/i.test(r.text))).toBe(false);
  });
});

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { WebSocket } from 'ws';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  createAskMatchService,
  createCommentaryWorker,
} from '../src/lib/aiMatch.js';
import { signAccessToken } from '../src/lib/auth.js';
import type { CommitBallEvent } from '../src/lib/simulator.js';
import { attachWsHub } from '../src/lib/wsHub.js';
import {
  createInMemoryMatchRepo,
  createInMemoryUserRepo,
  createSampleDemoMatch,
  TEST_JWT_SECRET,
} from './helpers.js';

function makeEvent(seq: number): CommitBallEvent {
  return {
    ball: {
      id: `ball-id-${seq}`,
      matchId: 'demo',
      seq,
      loopNumber: 0,
      innings: 1,
      over: 1,
      ballInOver: seq,
      legal: true,
      runsBat: 4,
      extrasType: 'none',
      extrasRuns: 0,
      totalRuns: 4,
      wicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      strikerId: 'mar-01',
      nonStrikerId: 'mar-02',
      bowlerId: 'dec-11',
      commentary: null,
      timestamp: new Date('2026-12-26T12:00:00.000Z'),
    },
    match: {
      id: 'demo',
      status: 'live',
      currentInnings: 1,
      nextSeq: seq + 1,
      loopCount: 0,
      runs: seq * 4,
      wickets: 0,
      legalBalls: seq,
      overs: `0.${seq}`,
      runRate: 24,
      targetRuns: null,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      strikerId: 'mar-01',
      nonStrikerId: 'mar-02',
      bowlerId: 'dec-11',
      updatedAt: new Date('2026-12-26T12:00:00.000Z'),
    },
    overCompleted: false,
    completedOverRuns: null,
    inningsCompleted: false,
    matchCompleted: false,
    isFirstBallOfOver: seq === 1,
  };
}

describe('Milestone 6: Async AI Commentary & Grounded Ask the Match', () => {
  it('generates commentary asynchronously without blocking live ball WS broadcast and updates exact ball', async () => {
    const saved: Array<{ id: string; commentary: string }> = [];
    let releaseGemini!: () => void;
    const geminiGate = new Promise<void>((resolve) => {
      releaseGemini = resolve;
    });

    const mockPrisma = {
      player: {
        async findMany() {
          return [
            { id: 'mar-01', name: 'Aarav Kulkarni' },
            { id: 'dec-11', name: 'Yashwant Gowda' },
          ];
        },
      },
      ball: {
        async update(args: { where: { id: string }; data: { commentary: string } }) {
          saved.push({ id: args.where.id, commentary: args.data.commentary });
          return args;
        },
      },
    } as unknown as Parameters<typeof createCommentaryWorker>[0]['prisma'];

    const server = http.createServer();
    const hub = attachWsHub({
      server,
      matchRepo: createInMemoryMatchRepo([createSampleDemoMatch()]),
      ballRepo: { async findBallsSince() { return []; } },
      path: '/ws',
      heartbeatIntervalMs: 60_000,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;

    const worker = createCommentaryWorker({
      prisma: mockPrisma,
      apiKey: 'unit-mock-gemini-key-1234567890',
      fetchImpl: (async () => {
        await geminiGate;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'Aarav Kulkarni cracks Yashwant Gowda for four.' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as unknown as typeof fetch,
      onCommentaryReady(update) {
        hub.publishCommentaryUpdate(update);
      },
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const events: Array<{ type: string; seq?: number; ballId?: string; commentary?: string }> = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('message', (d) => {
        const msg = JSON.parse(d.toString());
        events.push(msg);
        if (msg.type === 'replay_complete') resolve();
      });
      ws.on('error', reject);
    });

    // Ball broadcast happens immediately even while Gemini is blocked.
    const ev = makeEvent(3);
    hub.publishBallCommitted(ev);
    worker.enqueue(ev);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(events.some((e) => e.type === 'ball' && e.seq === 3)).toBe(true);
    expect(events.some((e) => e.type === 'commentary')).toBe(false);

    releaseGemini();
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(saved).toEqual([
      { id: 'ball-id-3', commentary: 'Aarav Kulkarni cracks Yashwant Gowda for four.' },
    ]);
    expect(events.find((e) => e.type === 'commentary')).toMatchObject({
      type: 'commentary',
      ballId: 'ball-id-3',
      seq: 3,
      commentary: 'Aarav Kulkarni cracks Yashwant Gowda for four.',
    });

    ws.close();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('falls back safely to factual commentary on Gemini failure/timeout without throwing', async () => {
    const saved: Array<{ id: string; commentary: string }> = [];
    const mockPrisma = {
      player: {
        async findMany() {
          return [
            { id: 'mar-01', name: 'Aarav Kulkarni' },
            { id: 'dec-11', name: 'Yashwant Gowda' },
          ];
        },
      },
      ball: {
        async update(args: { where: { id: string }; data: { commentary: string } }) {
          saved.push({ id: args.where.id, commentary: args.data.commentary });
          return args;
        },
      },
    } as unknown as Parameters<typeof createCommentaryWorker>[0]['prisma'];

    const worker = createCommentaryWorker({
      prisma: mockPrisma,
      apiKey: 'unit-mock-gemini-key-1234567890',
      fetchImpl: (async () => {
        throw new Error('timeout');
      }) as unknown as typeof fetch,
    });

    const line = await worker.processBall(makeEvent(1));
    expect(line).toContain('Aarav Kulkarni');
    expect(line).toContain('Yashwant Gowda');
    expect(line).toContain('4');
    expect(saved[0]?.id).toBe('ball-id-1');
  });

  it('answers top-scorer from deterministic DB facts, refuses unsupported questions, and handles Gemini outages', async () => {
    const mockPrisma = {
      match: {
        async findUnique(args: { where: { id: string } }) {
          if (args.where.id !== 'demo') return null;
          return {
            id: 'demo',
            title: 'Coastal Mariners vs Deccan Strikers',
            loopCount: 0,
            currentInnings: 1,
            runs: 11,
            wickets: 0,
            legalBalls: 3,
            targetRuns: null,
            homeTeam: { name: 'Coastal Mariners' },
            awayTeam: { name: 'Deccan Strikers' },
          };
        },
      },
      ball: {
        async findMany() {
          return [
            { innings: 1, over: 1, ballInOver: 1, legal: true, runsBat: 6, extrasType: 'none', extrasRuns: 0, totalRuns: 6, wicket: false, wicketType: null, strikerId: 'mar-01', bowlerId: 'dec-11' },
            { innings: 1, over: 1, ballInOver: 2, legal: true, runsBat: 4, extrasType: 'none', extrasRuns: 0, totalRuns: 4, wicket: false, wicketType: null, strikerId: 'mar-01', bowlerId: 'dec-11' },
            { innings: 1, over: 1, ballInOver: 3, legal: true, runsBat: 1, extrasType: 'none', extrasRuns: 0, totalRuns: 1, wicket: false, wicketType: null, strikerId: 'mar-02', bowlerId: 'dec-11' },
          ];
        },
      },
      player: {
        async findMany() {
          return [
            { id: 'mar-01', name: 'Aarav Kulkarni' },
            { id: 'mar-02', name: 'Rohan Menon' },
            { id: 'dec-11', name: 'Yashwant Gowda' },
          ];
        },
      },
    } as unknown as Parameters<typeof createAskMatchService>[0]['prisma'];

    const userRepo = createInMemoryUserRepo();
    const user = await userRepo.create({
      email: 'ask@example.com',
      passwordHash: 'hash',
      name: 'Ask Fan',
      role: 'fan',
    });
    const token = signAccessToken(user, TEST_JWT_SECRET, '1h');

    let capturedFacts = '';
    const askService = createAskMatchService({
      prisma: mockPrisma,
      apiKey: 'unit-mock-gemini-key-1234567890',
      fetchImpl: (async (_url, init) => {
        capturedFacts = String(init?.body ?? '');
        throw new Error('simulated gemini failure');
      }) as unknown as typeof fetch,
    });

    const app = createApp({
      userRepo,
      matchRepo: createInMemoryMatchRepo([createSampleDemoMatch()]),
      askService,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
      corsOrigin: 'http://localhost:5173',
    });

    // Unauth -> 401; invalid body -> 400; missing match -> 404.
    expect((await request(app).post('/api/matches/demo/ask').send({ question: 'Who is the top scorer?' })).status).toBe(401);
    expect((await request(app).post('/api/matches/demo/ask').set('Authorization', `Bearer ${token}`).send({ question: '   ' })).status).toBe(400);
    expect((await request(app).post('/api/matches/missing/ask').set('Authorization', `Bearer ${token}`).send({ question: 'Score?' })).status).toBe(404);

    // Top scorer (falls back to deterministic verified stats on Gemini outage).
    const topRes = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'Who is the top scorer?' });
    expect(topRes.status).toBe(200);
    expect(topRes.body.answer).toContain('Aarav Kulkarni');
    expect(topRes.body.answer).toContain('10');
    const parsedReq = JSON.parse(capturedFacts) as {
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    const embeddedPayload = JSON.parse(parsedReq.contents[0]!.parts[0]!.text) as {
      facts: { topScorer: { name: string; runs: number } };
    };
    expect(embeddedPayload.facts.topScorer).toMatchObject({
      name: 'Aarav Kulkarni',
      runs: 10,
    });

    // Unsupported question -> explicit refusal without calling Gemini.
    capturedFacts = '';
    const refuseRes = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({ question: 'What is the weather forecast and ticket price tomorrow?' });
    expect(refuseRes.status).toBe(200);
    expect(refuseRes.body.answer).toMatch(/only answer questions supported by the recorded match data/i);
    expect(capturedFacts).toBe('');
  });
});

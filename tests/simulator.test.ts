import 'dotenv/config';
import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { BallRepository } from '../src/lib/repositories.js';
import { reconstructScoreFromBalls } from '../src/lib/scoring.js';
import {
  createDemoSimulatorRunner,
  createPrismaSimulatorService,
  type MatchSimulatorService,
  type PersistedBallRecord,
} from '../src/lib/simulator.js';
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

describe('Simulator API contract and runner', () => {
  it('serves GET /api/matches/:id/balls?since=<seq> ascending and validates params', async () => {
    const balls: PersistedBallRecord[] = [1, 2, 3].map((seq) => ({
      id: `b-${seq}`,
      matchId: 'demo',
      seq,
      loopNumber: 0,
      innings: 1,
      over: 1,
      ballInOver: seq,
      legal: true,
      runsBat: 1,
      extrasType: 'none',
      extrasRuns: 0,
      totalRuns: 1,
      wicket: false,
      wicketType: null,
      dismissedPlayerId: null,
      strikerId: 'mar-01',
      nonStrikerId: 'mar-02',
      bowlerId: 'dec-11',
      commentary: null,
      timestamp: new Date('2026-12-26T10:00:00.000Z'),
    }));

    const ballRepo: BallRepository = {
      async findBallsSince(matchId, sinceSeq) {
        return balls.filter((b) => b.matchId === matchId && b.seq > sinceSeq);
      },
    };

    const userRepo = createInMemoryUserRepo();
    const matchRepo = createInMemoryMatchRepo([createSampleDemoMatch()]);
    const app = createApp({
      userRepo,
      matchRepo,
      ballRepo,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
      corsOrigin: 'http://localhost:5173',
    });

    const sinceZero = await request(app).get('/api/matches/demo/balls?since=0');
    expect(sinceZero.status).toBe(200);
    expect(sinceZero.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3]);

    const sinceOne = await request(app).get('/api/matches/demo/balls?since=1');
    expect(sinceOne.status).toBe(200);
    expect(sinceOne.body.balls.map((b: { seq: number }) => b.seq)).toEqual([2, 3]);

    const badSince = await request(app).get('/api/matches/demo/balls?since=-5');
    expect(badSince.status).toBe(400);

    const unknownMatch = await request(app).get('/api/matches/missing/balls?since=0');
    expect(unknownMatch.status).toBe(404);
  });

  it('prevents overlapping ticks in DemoSimulatorRunner and stops cleanly', async () => {
    let ticks = 0;
    let maxConcurrent = 0;
    let active = 0;
    const service: MatchSimulatorService = {
      async simulateNextDelivery() {
        ticks += 1;
        active += 1;
        maxConcurrent = Math.max(maxConcurrent, active);
        await new Promise((resolve) => setTimeout(resolve, 60));
        active -= 1;
        return null;
      },
    };

    const runner = createDemoSimulatorRunner({
      matchId: 'demo',
      intervalMs: 250,
      service,
    });
    runner.start();
    expect(runner.isRunning()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    await runner.stop();
    expect(runner.isRunning()).toBe(false);
    expect(ticks).toBeGreaterThanOrEqual(1);
    expect(maxConcurrent).toBe(1);
  });
});

describe.skipIf(!dbUrl)('Simulator PostgreSQL integration tests (Neon test branch)', () => {
  let prisma: PrismaClient;
  const tempMatchId = `itest-sim-${crypto.randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    const rosterPlayers = await prisma.player.findMany({
      where: { teamId: { in: ['team-mar', 'team-dec'] } },
      orderBy: [{ teamId: 'asc' }, { id: 'asc' }],
      select: { id: true, teamId: true },
    });

    await prisma.match.create({
      data: {
        id: tempMatchId,
        title: 'Integration Simulator Match',
        venue: 'Test Arena',
        oversPerInnings: 1,
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        battingTeamId: 'team-mar',
        bowlingTeamId: 'team-dec',
        status: 'live',
        currentInnings: 1,
        nextSeq: 1,
        loopCount: 0,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
      },
    });

    const marPlayers = rosterPlayers.filter((p) => p.teamId === 'team-mar');
    const decPlayers = rosterPlayers.filter((p) => p.teamId === 'team-dec');
    await prisma.matchPlayer.createMany({
      data: [
        ...marPlayers.map((p, i) => ({
          matchId: tempMatchId,
          playerId: p.id,
          teamId: p.teamId,
          playingXI: true,
          battingOrder: i + 1,
        })),
        ...decPlayers.map((p, i) => ({
          matchId: tempMatchId,
          playerId: p.id,
          teamId: p.teamId,
          playingXI: true,
          battingOrder: i + 1,
        })),
      ],
    });
  });

  afterAll(async () => {
    await prisma.ball.deleteMany({ where: { matchId: tempMatchId } });
    await prisma.match.deleteMany({ where: { id: tempMatchId } });
    await prisma.$disconnect();
  });

  it('persists extras/wickets, keeps seq monotonic across restarts & loops, and serializes concurrent writers', async () => {
    const svcA = createPrismaSimulatorService(prisma, { now: () => 1_700_000_000_000 });
    const svcB = createPrismaSimulatorService(prisma, { now: () => 1_700_000_000_000 });

    // Auto-mode simultaneous ticks with minIntervalMs: only one should emit.
    const autoResults = await Promise.all([
      svcA.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'auto',
        minIntervalMs: 2000,
        delivery: { runsBat: 4, extrasType: 'none', extrasRuns: 0, wicket: false },
      }),
      svcB.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'auto',
        minIntervalMs: 2000,
        delivery: { runsBat: 4, extrasType: 'none', extrasRuns: 0, wicket: false },
      }),
    ]);
    const committedAuto = autoResults.filter((r) => r !== null);
    expect(committedAuto).toHaveLength(1);
    expect(committedAuto[0]?.ball.seq).toBe(1);
    expect(committedAuto[0]?.ball.commentary).toBeNull();

    // Concurrent manual writers must serialize cleanly with unique increasing seq.
    const concurrent = await Promise.all([
      svcA.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'manual',
        delivery: { runsBat: 0, extrasType: 'wide', extrasRuns: 1, wicket: false },
      }),
      svcB.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'manual',
        delivery: { runsBat: 0, extrasType: 'none', extrasRuns: 0, wicket: true, wicketType: 'bowled' },
      }),
    ]);
    const seqs = concurrent.map((r) => r!.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([2, 3]);

    // Fresh service instance simulates process restart and completes innings 1 (4 more legal balls).
    const svcRestarted = createPrismaSimulatorService(prisma);
    for (let i = 0; i < 4; i += 1) {
      await svcRestarted.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'manual',
        delivery: { runsBat: 1, extrasType: 'none', extrasRuns: 0, wicket: false },
      });
    }

    const afterInn1 = await prisma.match.findUniqueOrThrow({ where: { id: tempMatchId } });
    expect(afterInn1.currentInnings).toBe(2);
    expect(afterInn1.targetRuns).toBe(10); // 4 + 1(w) + 0(W) + 4(1s) = 9 -> target 10
    expect(afterInn1.nextSeq).toBe(8);

    // Chase target in 2 balls (6 + 4) -> loopCount increments to 1, seq continues at 10.
    await svcRestarted.simulateNextDelivery({
      matchId: tempMatchId,
      mode: 'manual',
      delivery: { runsBat: 6, extrasType: 'none', extrasRuns: 0, wicket: false },
    });
    const loopEnd = await svcRestarted.simulateNextDelivery({
      matchId: tempMatchId,
      mode: 'manual',
      delivery: { runsBat: 4, extrasType: 'none', extrasRuns: 0, wicket: false },
    });
    expect(loopEnd?.matchCompleted).toBe(true);
    expect(loopEnd?.match.loopCount).toBe(1);
    expect(loopEnd?.match.nextSeq).toBe(10);

    // Verify ball 1 of loop 1 gets seq=10 (strictly monotonic across loops).
    const loop1Ball1 = await svcRestarted.simulateNextDelivery({
      matchId: tempMatchId,
      mode: 'manual',
      delivery: { runsBat: 2, extrasType: 'none', extrasRuns: 0, wicket: false },
    });
    expect(loop1Ball1?.ball.seq).toBe(10);
    expect(loop1Ball1?.ball.loopNumber).toBe(1);

    // Verify deterministic reconstruction matches persisted Innings 1 score.
    const allBalls = await prisma.ball.findMany({
      where: { matchId: tempMatchId },
      orderBy: { seq: 'asc' },
    });
    expect(allBalls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const inn1Reconstructed = reconstructScoreFromBalls(allBalls, { loopNumber: 0, innings: 1 });
    expect(inn1Reconstructed).toMatchObject({
      runs: 9,
      wickets: 1,
      legalBalls: 6,
      overs: '1.0',
      runRate: 9,
    });
  });
});

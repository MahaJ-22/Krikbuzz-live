import 'dotenv/config';
import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { signAccessToken } from '../src/lib/auth.js';
import {
  calculatePredictionPoints,
  createPredictionForCurrentLoop,
  createPrismaPredictionService,
  DuplicatePredictionError,
  getBucketForRuns,
  predictionRequestSchema,
  scoreOverPredictions,
  type CreatePredictionInput,
  type LeaderboardEntry,
  type PredictionRecord,
  type PredictionRepository,
} from '../src/lib/predictions.js';
import {
  createPrismaMatchRepository,
  createPrismaUserRepository,
  type MatchRecord,
  type MatchRepository,
} from '../src/lib/repositories.js';
import { createPrismaSimulatorService } from '../src/lib/simulator.js';
import { createSampleDemoMatch, TEST_JWT_SECRET } from './helpers.js';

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

function createInMemoryPredictionRepo(): PredictionRepository & { rows: PredictionRecord[] } {
  const rows: PredictionRecord[] = [];
  return {
    rows,
    async create(input: CreatePredictionInput) {
      const duplicate = rows.some(
        (r) =>
          r.matchId === input.matchId &&
          r.loopNumber === input.loopNumber &&
          r.userId === input.userId &&
          r.innings === input.innings &&
          r.over === input.over,
      );
      if (duplicate) {
        throw new DuplicatePredictionError();
      }
      const record: PredictionRecord = {
        id: crypto.randomUUID(),
        matchId: input.matchId,
        loopNumber: input.loopNumber,
        userId: input.userId,
        innings: input.innings,
        over: input.over,
        bucket: input.bucket,
        points: null,
        scoredAt: null,
        createdAt: new Date(),
      };
      rows.push(record);
      return record;
    },
    async scoreUnscoredForOver(input) {
      let updated = 0;
      for (const row of rows) {
        if (
          row.matchId === input.matchId &&
          row.loopNumber === input.loopNumber &&
          row.innings === input.innings &&
          row.over === input.over &&
          row.scoredAt === null
        ) {
          row.points = calculatePredictionPoints(row.bucket, input.actualRuns);
          row.scoredAt = input.scoredAt;
          updated += 1;
        }
      }
      return updated;
    },
    async getCumulativeLeaderboard(matchId) {
      const totals = new Map<string, LeaderboardEntry>();
      for (const row of rows) {
        if (row.matchId !== matchId || row.scoredAt === null || row.points === null) {
          continue;
        }
        const entry = totals.get(row.userId) ?? {
          userId: row.userId,
          totalPoints: 0,
          scoredPredictions: 0,
          exactHits: 0,
        };
        entry.totalPoints += row.points;
        entry.scoredPredictions += 1;
        if (row.points === 10) {
          entry.exactHits += 1;
        }
        totals.set(row.userId, entry);
      }
      return [...totals.values()].sort(
        (a, b) =>
          b.totalPoints - a.totalPoints ||
          b.exactHits - a.exactHits ||
          a.userId.localeCompare(b.userId),
      );
    },
  };
}

function createMutableMatchRepo(initial: MatchRecord): MatchRepository & { current: MatchRecord } {
  const state = { current: initial };
  return {
    get current() {
      return state.current;
    },
    set current(value: MatchRecord) {
      state.current = value;
    },
    async listMatches() {
      return [state.current];
    },
    async findMatchById(id) {
      return state.current.id === id ? state.current : null;
    },
  };
}

describe('H1: Prediction uniqueness and scoring across simulator loops', () => {
  it('keeps API request schema limited to innings, over, and bucket (strips client loopNumber)', () => {
    const parsed = predictionRequestSchema.parse({
      innings: 1,
      over: 3,
      bucket: '6-10',
      loopNumber: 999,
    });

    expect(parsed).toEqual({ innings: 1, over: 3, bucket: '6-10' });
    expect(parsed).not.toHaveProperty('loopNumber');
  });

  it('derives loopNumber from Match.loopCount and ignores spoofed client loopNumber', async () => {
    const matchRepo = createMutableMatchRepo({ ...createSampleDemoMatch(), loopCount: 2 });
    const predictionRepo = createInMemoryPredictionRepo();

    const record = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-1',
      body: { innings: 1, over: 1, bucket: '0-5', loopNumber: 0 },
    });

    expect(record.loopNumber).toBe(2);
  });

  it('allows the same user to predict the same innings/over in different loops while blocking duplicates within a loop', async () => {
    const matchRepo = createMutableMatchRepo({ ...createSampleDemoMatch(), loopCount: 0 });
    const predictionRepo = createInMemoryPredictionRepo();

    const loop0 = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-1',
      body: { innings: 1, over: 2, bucket: '0-5' },
    });
    expect(loop0.loopNumber).toBe(0);

    // Duplicate in loop 0 must fail.
    await expect(
      createPredictionForCurrentLoop({
        matchRepo,
        predictionRepo,
        matchId: 'demo',
        userId: 'fan-1',
        body: { innings: 1, over: 2, bucket: '6-10' },
      }),
    ).rejects.toBeInstanceOf(DuplicatePredictionError);

    // Advance match to simulator loop 1; same user + innings + over must succeed.
    matchRepo.current = { ...matchRepo.current, loopCount: 1 };
    const loop1 = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-1',
      body: { innings: 1, over: 2, bucket: '11+' },
    });
    expect(loop1.loopNumber).toBe(1);
    expect(predictionRepo.rows).toHaveLength(2);
  });

  it('isolates scoring strictly to the matching loop and accumulates leaderboard across loops', async () => {
    const matchRepo = createMutableMatchRepo({ ...createSampleDemoMatch(), loopCount: 0 });
    const predictionRepo = createInMemoryPredictionRepo();

    // Loop 0: fan-1 unscored exact ('0-5'), fan-2 exact ('6-10' scored with 8 -> +10)
    const fan1Loop0 = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-1',
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    const fan2Loop0 = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-2',
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    // Mark fan-2 loop 0 scored previously; leave fan-1 loop 0 unscored to verify loop 1 scoring ignores it.
    fan2Loop0.points = 10;
    fan2Loop0.scoredAt = new Date('2026-12-25T10:00:00.000Z');

    // Loop 1: fan-1 predicts '11+', fan-2 predicts '6-10'.
    matchRepo.current = { ...matchRepo.current, loopCount: 1 };
    const fan1Loop1 = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-1',
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    const fan2Loop1 = await createPredictionForCurrentLoop({
      matchRepo,
      predictionRepo,
      matchId: 'demo',
      userId: 'fan-2',
      body: { innings: 1, over: 1, bucket: '6-10' },
    });

    // Score loop 1 over 1 with 12 runs -> '11+' exact (+10), '6-10' adjacent (+3).
    const scoredCount = await scoreOverPredictions({
      predictionRepo,
      matchId: 'demo',
      loopNumber: 1,
      innings: 1,
      over: 1,
      actualRuns: 12,
      scoredAt: new Date('2026-12-25T12:00:00.000Z'),
    });

    expect(scoredCount).toBe(2);
    // Loop 0 rows must be completely untouched.
    expect(fan1Loop0.points).toBeNull();
    expect(fan1Loop0.scoredAt).toBeNull();
    expect(fan2Loop0.points).toBe(10);
    // Loop 1 rows scored accurately.
    expect(fan1Loop1.points).toBe(10);
    expect(fan2Loop1.points).toBe(3);

    // Re-running scoring on loop 1 must be idempotent.
    const rescoredCount = await scoreOverPredictions({
      predictionRepo,
      matchId: 'demo',
      loopNumber: 1,
      innings: 1,
      over: 1,
      actualRuns: 0,
    });
    expect(rescoredCount).toBe(0);
    expect(fan1Loop1.points).toBe(10);
    expect(fan2Loop1.points).toBe(3);

    // Leaderboard sums cumulatively across loops.
    const leaderboard = await predictionRepo.getCumulativeLeaderboard('demo');
    expect(leaderboard).toEqual([
      { userId: 'fan-2', totalPoints: 13, scoredPredictions: 2, exactHits: 1 },
      { userId: 'fan-1', totalPoints: 10, scoredPredictions: 1, exactHits: 1 },
    ]);
  });

  it('maps bucket boundaries and computes exact/adjacent/zero points accurately', () => {
    expect(getBucketForRuns(0)).toBe('0-5');
    expect(getBucketForRuns(5)).toBe('0-5');
    expect(getBucketForRuns(6)).toBe('6-10');
    expect(getBucketForRuns(10)).toBe('6-10');
    expect(getBucketForRuns(11)).toBe('11+');
    expect(getBucketForRuns(24)).toBe('11+');

    expect(calculatePredictionPoints('0-5', 5)).toBe(10);
    expect(calculatePredictionPoints('0-5', 6)).toBe(3);
    expect(calculatePredictionPoints('0-5', 11)).toBe(0);
    expect(calculatePredictionPoints('6-10', 5)).toBe(3);
    expect(calculatePredictionPoints('6-10', 10)).toBe(10);
    expect(calculatePredictionPoints('6-10', 11)).toBe(3);
    expect(calculatePredictionPoints('11+', 5)).toBe(0);
    expect(calculatePredictionPoints('11+', 10)).toBe(3);
    expect(calculatePredictionPoints('11+', 11)).toBe(10);
  });
});

describe.skipIf(!dbUrl)('Predictions & Leaderboard PostgreSQL integration (Neon test branch)', () => {
  let prisma: PrismaClient;
  let app: ReturnType<typeof createApp>;
  let simService: ReturnType<typeof createPrismaSimulatorService>;
  const tempMatchId = `itest-pred-${crypto.randomUUID().slice(0, 8)}`;
  const fanAEmail = `pred-a-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const fanBEmail = `pred-b-${crypto.randomUUID().slice(0, 8)}@example.com`;
  let tokenA = '';
  let tokenB = '';
  let userAId = '';
  let userBId = '';

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    simService = createPrismaSimulatorService(prisma);
    app = createApp({
      userRepo: createPrismaUserRepository(prisma),
      matchRepo: createPrismaMatchRepository(prisma),
      simulatorService: simService,
      predictionService: createPrismaPredictionService(prisma),
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
      corsOrigin: 'http://localhost:5173',
    });

    const [uA, uB] = await Promise.all([
      prisma.user.create({
        data: { email: fanAEmail, passwordHash: 'unused-hash-a', name: 'Fan Alpha', role: 'fan' },
      }),
      prisma.user.create({
        data: { email: fanBEmail, passwordHash: 'unused-hash-b', name: 'Fan Beta', role: 'fan' },
      }),
    ]);
    userAId = uA.id;
    userBId = uB.id;
    tokenA = signAccessToken(uA, TEST_JWT_SECRET, '1h');
    tokenB = signAccessToken(uB, TEST_JWT_SECRET, '1h');

    const players = await prisma.player.findMany({
      where: { teamId: { in: ['team-mar', 'team-dec'] } },
      orderBy: [{ teamId: 'asc' }, { id: 'asc' }],
      select: { id: true, teamId: true },
    });
    await prisma.match.create({
      data: {
        id: tempMatchId,
        title: 'Predictions Integration Match',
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
    await prisma.matchPlayer.createMany({
      data: players.map((p, i) => ({
        matchId: tempMatchId,
        playerId: p.id,
        teamId: p.teamId,
        playingXI: true,
        battingOrder: (i % 11) + 1,
      })),
    });
  });

  afterAll(async () => {
    await prisma.prediction.deleteMany({ where: { matchId: tempMatchId } });
    await prisma.ball.deleteMany({ where: { matchId: tempMatchId } });
    await prisma.match.deleteMany({ where: { id: tempMatchId } });
    await prisma.user.deleteMany({ where: { id: { in: [userAId, userBId] } } });
    await prisma.$disconnect();
  });

  it('enforces auth, validation, concurrent uniqueness, wide/no-ball lock, atomic scoring, and cross-loop leaderboard', async () => {
    // Unauthenticated rejected with 401; invalid bucket/over rejected with 400.
    const unauth = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(unauth.status).toBe(401);

    const badBucket = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 1, bucket: '1-5' });
    expect(badBucket.status).toBe(400);

    const badOver = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 2, bucket: '0-5' });
    expect(badOver.status).toBe(400);

    // Concurrent duplicate submissions for Fan Alpha on loop 0 innings 1 over 1 -> exactly one 201, others 409.
    const concurrentA = await Promise.all([
      request(app)
        .post(`/api/matches/${tempMatchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over: 1, bucket: '6-10', loopNumber: 999 }),
      request(app)
        .post(`/api/matches/${tempMatchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over: 1, bucket: '0-5' }),
      request(app)
        .post(`/api/matches/${tempMatchId}/predictions`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ innings: 1, over: 1, bucket: '11+' }),
    ]);
    const statusesA = concurrentA.map((r) => r.status).sort();
    expect(statusesA).toEqual([201, 409, 409]);
    const winnerA = concurrentA.find((r) => r.status === 201)!;
    expect(winnerA.body.prediction.loopNumber).toBe(0);
    const chosenBucketA = winnerA.body.prediction.bucket as '0-5' | '6-10' | '11+';

    // Fan Beta predicts '0-5' for loop 0 innings 1 over 1 BEFORE any ball.
    const predB0 = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(predB0.status).toBe(201);

    // First delivery is a WIDE (illegal!) -> MUST immediately lock innings 1 over 1.
    await simService.simulateNextDelivery({
      matchId: tempMatchId,
      mode: 'manual',
      delivery: { runsBat: 0, extrasType: 'wide', extrasRuns: 1, wicket: false },
    });

    const afterWide = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(afterWide.status).toBe(409);

    // Also verify NO-BALL locks innings 2 over 1 immediately.
    // First finish innings 1 (6 legal 1-run balls -> total = 1(wide) + 6 = 7 runs -> target 8).
    for (let i = 0; i < 6; i += 1) {
      await simService.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'manual',
        delivery: { runsBat: 1, extrasType: 'none', extrasRuns: 0, wicket: false },
      });
    }

    // Fan Alpha predicts '11+' for innings 2 over 1 BEFORE the no-ball.
    const predAInn2 = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 2, over: 1, bucket: '11+' });
    expect(predAInn2.status).toBe(201);

    // First delivery of innings 2 over 1 is a NO-BALL (+1 extra + 4 bat = 5 runs).
    await simService.simulateNextDelivery({
      matchId: tempMatchId,
      mode: 'manual',
      delivery: { runsBat: 4, extrasType: 'no_ball', extrasRuns: 1, wicket: false },
    });

    const afterNoBall = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 2, over: 1, bucket: '6-10' });
    expect(afterNoBall.status).toBe(409);

    // Chase finishes with a 4 -> total innings 2 over 1 = 9 runs (bucket '6-10'), loop advances to 1.
    const finishRes = await simService.simulateNextDelivery({
      matchId: tempMatchId,
      mode: 'manual',
      delivery: { runsBat: 4, extrasType: 'none', extrasRuns: 0, wicket: false },
    });
    expect(finishRes?.matchCompleted).toBe(true);
    expect(finishRes?.match.loopCount).toBe(1);
    expect(finishRes?.predictionsScored).toBe(1);

    // Loop 1 allows Fan Alpha & Fan Beta to predict innings 1 over 1 again (isolated from loop 0).
    const predALoop1 = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ innings: 1, over: 1, bucket: '11+' });
    expect(predALoop1.status).toBe(201);
    expect(predALoop1.body.prediction.loopNumber).toBe(1);

    const predBLoop1 = await request(app)
      .post(`/api/matches/${tempMatchId}/predictions`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    expect(predBLoop1.status).toBe(201);

    // Score loop 1 innings 1 over 1 with 12 runs (six 2s -> '11+': Alpha +10, Beta +0).
    for (let i = 0; i < 6; i += 1) {
      await simService.simulateNextDelivery({
        matchId: tempMatchId,
        mode: 'manual',
        delivery: { runsBat: 2, extrasType: 'none', extrasRuns: 0, wicket: false },
      });
    }

    const expectedA = calculatePredictionPoints(chosenBucketA, 7) + 3 + 10; // inn1(7) + inn2(9->adj 3) + loop1(12->exact 10)
    const expectedB = calculatePredictionPoints('0-5', 7) + 0; // inn1(7->adj 3) + loop1(12->0)

    const lbRes = await request(app).get(`/api/matches/${tempMatchId}/leaderboard`);
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.matchId).toBe(tempMatchId);
    expect(lbRes.body.leaderboard).toEqual([
      expect.objectContaining({
        rank: 1,
        userId: userAId,
        name: 'Fan Alpha',
        totalPoints: expectedA,
      }),
      expect.objectContaining({
        rank: 2,
        userId: userBId,
        name: 'Fan Beta',
        totalPoints: expectedB,
      }),
    ]);
    expect(lbRes.body.leaderboard[0]).not.toHaveProperty('email');
    expect(lbRes.body.leaderboard[0]).not.toHaveProperty('passwordHash');
  });
});

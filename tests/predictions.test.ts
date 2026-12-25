import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  calculatePredictionPoints,
  createPredictionForCurrentLoop,
  DuplicatePredictionError,
  predictionRequestSchema,
  scoreOverPredictions,
  type CreatePredictionInput,
  type LeaderboardEntry,
  type PredictionRecord,
  type PredictionRepository,
} from '../src/lib/predictions.js';
import type { MatchRecord, MatchRepository } from '../src/lib/repositories.js';
import { createSampleDemoMatch } from './helpers.js';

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
});

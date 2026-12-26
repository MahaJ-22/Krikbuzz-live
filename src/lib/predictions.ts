import type { PredictionBucket, Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { MatchRepository } from './repositories.js';

export type PredictionBucketValue = '0-5' | '6-10' | '11+';

/**
 * Required public API request body for POST /api/matches/:id/predictions.
 * Note: loopNumber is intentionally NOT part of this schema; it is derived
 * exclusively on the server from Match.loopCount and any client-supplied value is stripped.
 */
export const predictionRequestSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export type PredictionRequestInput = z.infer<typeof predictionRequestSchema>;

export interface PredictionRecord {
  id: string;
  matchId: string;
  loopNumber: number;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucketValue;
  points: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}

export interface CreatePredictionInput {
  matchId: string;
  loopNumber: number;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucketValue;
}

export interface ScorePredictionsInput {
  matchId: string;
  loopNumber: number;
  innings: number;
  over: number;
  actualRuns: number;
  scoredAt?: Date;
}

export interface LeaderboardEntry {
  userId: string;
  totalPoints: number;
  scoredPredictions: number;
  exactHits: number;
}

export interface PublicLeaderboardEntry extends LeaderboardEntry {
  rank: number;
  name: string;
}

export interface PredictionRepository {
  create(input: CreatePredictionInput): Promise<PredictionRecord>;
  scoreUnscoredForOver(input: ScorePredictionsInput & { scoredAt: Date }): Promise<number>;
  getCumulativeLeaderboard(matchId: string): Promise<LeaderboardEntry[]>;
}

export class MatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match not found: ${matchId}`);
    this.name = 'MatchNotFoundError';
  }
}

export class DuplicatePredictionError extends Error {
  constructor() {
    super('Prediction already submitted for this match loop, innings, and over.');
    this.name = 'DuplicatePredictionError';
  }
}

export class OverLockedError extends Error {
  constructor(message = 'Predictions are locked because this over has already started.') {
    super(message);
    this.name = 'OverLockedError';
  }
}

export class InvalidOverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOverError';
  }
}

const BUCKET_ORDER: readonly PredictionBucketValue[] = ['0-5', '6-10', '11+'];

const TO_PRISMA_BUCKET: Record<PredictionBucketValue, PredictionBucket> = {
  '0-5': 'ZERO_TO_FIVE',
  '6-10': 'SIX_TO_TEN',
  '11+': 'ELEVEN_PLUS',
};

const FROM_PRISMA_BUCKET: Record<PredictionBucket, PredictionBucketValue> = {
  ZERO_TO_FIVE: '0-5',
  SIX_TO_TEN: '6-10',
  ELEVEN_PLUS: '11+',
};

export function getBucketForRuns(runs: number): PredictionBucketValue {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

export function calculatePredictionPoints(
  predicted: PredictionBucketValue,
  actualRuns: number,
): number {
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(getBucketForRuns(actualRuns));
  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

export async function createPredictionForCurrentLoop(deps: {
  matchRepo: MatchRepository;
  predictionRepo: PredictionRepository;
  matchId: string;
  userId: string;
  body: unknown;
}): Promise<PredictionRecord> {
  const parsed = predictionRequestSchema.parse(deps.body);
  const match = await deps.matchRepo.findMatchById(deps.matchId);
  if (!match) {
    throw new MatchNotFoundError(deps.matchId);
  }

  return deps.predictionRepo.create({
    matchId: match.id,
    loopNumber: match.loopCount,
    userId: deps.userId,
    innings: parsed.innings,
    over: parsed.over,
    bucket: parsed.bucket,
  });
}

export async function scoreOverPredictions(deps: {
  predictionRepo: PredictionRepository;
  matchId: string;
  loopNumber: number;
  innings: number;
  over: number;
  actualRuns: number;
  scoredAt?: Date;
}): Promise<number> {
  return deps.predictionRepo.scoreUnscoredForOver({
    matchId: deps.matchId,
    loopNumber: deps.loopNumber,
    innings: deps.innings,
    over: deps.over,
    actualRuns: deps.actualRuns,
    scoredAt: deps.scoredAt ?? new Date(),
  });
}

/**
 * Atomically scores all unscored predictions for one completed over inside an active DB transaction.
 * Strict (matchId, loopNumber, innings, over) scoping + scoredAt IS NULL guarantees loop isolation
 * and idempotency (no double scoring).
 */
export async function scoreUnscoredPredictionsTx(
  tx: Prisma.TransactionClient,
  input: ScorePredictionsInput & { scoredAt: Date },
): Promise<number> {
  const pending = await tx.prediction.findMany({
    where: {
      matchId: input.matchId,
      loopNumber: input.loopNumber,
      innings: input.innings,
      over: input.over,
      scoredAt: null,
    },
    select: {
      id: true,
      bucket: true,
    },
  });

  let updated = 0;
  for (const row of pending) {
    const bucket = FROM_PRISMA_BUCKET[row.bucket];
    const points = calculatePredictionPoints(bucket, input.actualRuns);
    const res = await tx.prediction.updateMany({
      where: { id: row.id, scoredAt: null },
      data: { points, scoredAt: input.scoredAt },
    });
    updated += res.count;
  }
  return updated;
}

export interface PredictionService {
  submitPrediction(params: {
    matchId: string;
    userId: string;
    input: PredictionRequestInput;
  }): Promise<PredictionRecord>;
  getLeaderboard(matchId: string): Promise<PublicLeaderboardEntry[]>;
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

interface LockedMatchForPrediction {
  id: string;
  oversPerInnings: number;
  currentInnings: number;
  loopCount: number;
}

export function createPrismaPredictionService(prisma: PrismaClient): PredictionService {
  return {
    async submitPrediction({ matchId, userId, input }) {
      try {
        return await prisma.$transaction(
          async (tx) => {
            // Lock Match row so prediction submission cannot race the first ball of an over.
            const rows = await tx.$queryRaw<LockedMatchForPrediction[]>`
              SELECT id, "oversPerInnings", "currentInnings", "loopCount"
              FROM "Match"
              WHERE id = ${matchId}
              FOR UPDATE
            `;
            const match = rows[0];
            if (!match) {
              throw new MatchNotFoundError(matchId);
            }

            if (input.over > match.oversPerInnings) {
              throw new InvalidOverError(
                `Over must be between 1 and ${match.oversPerInnings} for this match.`,
              );
            }

            if (input.innings < match.currentInnings) {
              throw new OverLockedError(
                'Predictions are locked because this innings has already completed.',
              );
            }

            // Lock on the VERY FIRST delivery of the over — even if it is a wide or no-ball.
            const firstDelivery = await tx.ball.findFirst({
              where: {
                matchId: match.id,
                loopNumber: match.loopCount,
                innings: input.innings,
                over: input.over,
              },
              select: { id: true },
            });
            if (firstDelivery) {
              throw new OverLockedError();
            }

            const created = await tx.prediction.create({
              data: {
                matchId: match.id,
                loopNumber: match.loopCount,
                userId,
                innings: input.innings,
                over: input.over,
                bucket: TO_PRISMA_BUCKET[input.bucket],
              },
            });

            return {
              id: created.id,
              matchId: created.matchId,
              loopNumber: created.loopNumber,
              userId: created.userId,
              innings: created.innings,
              over: created.over,
              bucket: FROM_PRISMA_BUCKET[created.bucket],
              points: created.points,
              scoredAt: created.scoredAt,
              createdAt: created.createdAt,
            };
          },
          { maxWait: 5000, timeout: 10000 },
        );
      } catch (error) {
        if (isPrismaUniqueViolation(error)) {
          throw new DuplicatePredictionError();
        }
        throw error;
      }
    },

    async getLeaderboard(matchId) {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new MatchNotFoundError(matchId);
      }

      // Cumulative across all simulator loops for this match.
      const rows = await prisma.prediction.findMany({
        where: {
          matchId,
          scoredAt: { not: null },
          points: { not: null },
        },
        select: {
          userId: true,
          points: true,
          user: { select: { name: true } },
        },
      });

      const totals = new Map<string, Omit<PublicLeaderboardEntry, 'rank'>>();
      for (const row of rows) {
        const pts = row.points ?? 0;
        const entry = totals.get(row.userId) ?? {
          userId: row.userId,
          name: row.user.name,
          totalPoints: 0,
          scoredPredictions: 0,
          exactHits: 0,
        };
        entry.totalPoints += pts;
        entry.scoredPredictions += 1;
        if (pts === 10) {
          entry.exactHits += 1;
        }
        totals.set(row.userId, entry);
      }

      return [...totals.values()]
        .sort(
          (a, b) =>
            b.totalPoints - a.totalPoints ||
            b.exactHits - a.exactHits ||
            a.userId.localeCompare(b.userId),
        )
        .map((entry, idx) => ({
          rank: idx + 1,
          ...entry,
        }));
    },
  };
}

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

const BUCKET_ORDER: readonly PredictionBucketValue[] = ['0-5', '6-10', '11+'];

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

import { Router, type RequestHandler } from 'express';
import {
  AskMatchNotFoundError,
  askRequestSchema,
  type AskMatchService,
} from '../lib/aiMatch.js';
import { ModerationUnavailableError } from '../lib/aiModeration.js';
import {
  ChatMatchNotFoundError,
  chatRequestSchema,
  ModerationBlockedError,
  type ChatService,
} from '../lib/chat.js';
import {
  DuplicatePredictionError,
  InvalidOverError,
  MatchNotFoundError,
  OverLockedError,
  predictionRequestSchema,
  type PredictionService,
} from '../lib/predictions.js';
import type { BallRepository, MatchRecord, MatchRepository } from '../lib/repositories.js';
import { computeRunRate, formatOvers } from '../lib/scoring.js';
import {
  SimulatorMatchNotFoundError,
  type MatchSimulatorService,
  type PersistedBallRecord,
} from '../lib/simulator.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

function toMatchSummary(match: MatchRecord) {
  return {
    id: match.id,
    title: match.title,
    venue: match.venue,
    status: match.status,
    oversPerInnings: match.oversPerInnings,
    currentInnings: match.currentInnings,
    nextSeq: match.nextSeq,
    loopCount: match.loopCount,
    runs: match.runs,
    wickets: match.wickets,
    legalBalls: match.legalBalls,
    overs: formatOvers(match.legalBalls),
    runRate: computeRunRate(match.runs, match.legalBalls),
    targetRuns: match.targetRuns,
    battingTeamId: match.battingTeamId,
    bowlingTeamId: match.bowlingTeamId,
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    startedAt: match.startedAt ? match.startedAt.toISOString() : null,
    completedAt: match.completedAt ? match.completedAt.toISOString() : null,
    updatedAt: match.updatedAt.toISOString(),
  };
}

function toBallDto(ball: PersistedBallRecord) {
  return {
    id: ball.id,
    matchId: ball.matchId,
    seq: ball.seq,
    loopNumber: ball.loopNumber,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    legal: ball.legal,
    runsBat: ball.runsBat,
    extrasType: ball.extrasType,
    extrasRuns: ball.extrasRuns,
    totalRuns: ball.totalRuns,
    wicket: ball.wicket,
    wicketType: ball.wicketType,
    dismissedPlayerId: ball.dismissedPlayerId,
    strikerId: ball.strikerId,
    nonStrikerId: ball.nonStrikerId,
    bowlerId: ball.bowlerId,
    commentary: ball.commentary,
    timestamp: ball.timestamp.toISOString(),
  };
}

function parseSinceParam(raw: unknown): number | null {
  if (raw === undefined || raw === '') {
    return 0;
  }
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return null;
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

export interface ChatRateLimitConfig {
  max?: number;
  windowMs?: number;
  now?: () => number;
}

export function createMatchesRouter(deps: {
  matchRepo: MatchRepository;
  ballRepo?: BallRepository;
  simulatorService?: MatchSimulatorService;
  predictionService?: PredictionService;
  chatService?: ChatService;
  askService?: AskMatchService;
  chatRateLimit?: ChatRateLimitConfig;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}): Router {
  const router = Router();
  const chatLimiter = createRateLimiter({
    keyPrefix: 'match-chat',
    windowMs: deps.chatRateLimit?.windowMs ?? 10_000,
    max: deps.chatRateLimit?.max ?? 5,
    now: deps.chatRateLimit?.now,
    keyGenerator: (req) => req.user?.id ?? req.ip ?? 'unknown',
    message: 'Rate limit exceeded: maximum 5 chat messages per 10 seconds.',
  });

  // Public read endpoint so spectators can browse live matches before signing in.
  router.get('/', async (_req, res) => {
    const matches = await deps.matchRepo.listMatches();
    res.status(200).json({ matches: matches.map(toMatchSummary) });
  });

  // Public read endpoint: returns balls strictly with seq > since in ascending order.
  router.get('/:id/balls', async (req, res) => {
    if (!deps.ballRepo) {
      res.status(501).json({ error: 'Not Implemented' });
      return;
    }

    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId) {
      res.status(400).json({ error: 'Match ID is required.' });
      return;
    }

    const since = parseSinceParam(req.query.since);
    if (since === null) {
      res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
      return;
    }

    const match = await deps.matchRepo.findMatchById(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const balls = await deps.ballRepo.findBallsSince(matchId, since);
    res.status(200).json({ balls: balls.map(toBallDto) });
  });

  // Authenticated prediction submission for the active loop before the over starts.
  router.post('/:id/predictions', deps.requireAuth, async (req, res) => {
    if (!deps.predictionService) {
      res.status(501).json({ error: 'Not Implemented' });
      return;
    }

    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId) {
      res.status(400).json({ error: 'Match ID is required.' });
      return;
    }

    const parsed = predictionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    try {
      const prediction = await deps.predictionService.submitPrediction({
        matchId,
        userId: req.user!.id,
        input: parsed.data,
      });
      res.status(201).json({
        prediction: {
          id: prediction.id,
          matchId: prediction.matchId,
          loopNumber: prediction.loopNumber,
          userId: prediction.userId,
          innings: prediction.innings,
          over: prediction.over,
          bucket: prediction.bucket,
          points: prediction.points,
          scoredAt: prediction.scoredAt ? prediction.scoredAt.toISOString() : null,
          createdAt: prediction.createdAt.toISOString(),
        },
      });
    } catch (error) {
      if (error instanceof MatchNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      if (error instanceof InvalidOverError) {
        res.status(400).json({ error: error.message });
        return;
      }
      if (error instanceof DuplicatePredictionError || error instanceof OverLockedError) {
        res.status(409).json({ error: error.message });
        return;
      }
      throw error;
    }
  });

  // Public cumulative leaderboard across simulator loops for a match.
  router.get('/:id/leaderboard', async (req, res) => {
    if (!deps.predictionService) {
      res.status(501).json({ error: 'Not Implemented' });
      return;
    }

    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId) {
      res.status(400).json({ error: 'Match ID is required.' });
      return;
    }

    try {
      const leaderboard = await deps.predictionService.getLeaderboard(matchId);
      res.status(200).json({ matchId, leaderboard });
    } catch (error) {
      if (error instanceof MatchNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      throw error;
    }
  });

  // Authenticated match-scoped fan chat with rolling 5/10s rate limit and AI moderation.
  router.post('/:id/chat', deps.requireAuth, chatLimiter, async (req, res) => {
    if (!deps.chatService) {
      res.status(501).json({ error: 'Not Implemented' });
      return;
    }

    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId) {
      res.status(400).json({ error: 'Match ID is required.' });
      return;
    }

    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    try {
      const message = await deps.chatService.postMessage({
        matchId,
        userId: req.user!.id,
        userName: req.user!.name,
        text: parsed.data.text,
      });
      res.status(201).json({
        message: {
          ...message,
          createdAt: message.createdAt.toISOString(),
        },
      });
    } catch (error) {
      if (error instanceof ChatMatchNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      if (error instanceof ModerationBlockedError) {
        res.status(422).json({ error: error.message });
        return;
      }
      if (error instanceof ModerationUnavailableError) {
        res.status(503).json({ error: error.message });
        return;
      }
      throw error;
    }
  });

  // Authenticated Ask the Match Q&A grounded strictly in persisted match data.
  router.post('/:id/ask', deps.requireAuth, async (req, res) => {
    if (!deps.askService) {
      res.status(501).json({ error: 'Not Implemented' });
      return;
    }

    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId) {
      res.status(400).json({ error: 'Match ID is required.' });
      return;
    }

    const parsed = askRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    try {
      const answer = await deps.askService.answerQuestion({
        matchId,
        question: parsed.data.question,
      });
      res.status(200).json({ answer });
    } catch (error) {
      if (error instanceof AskMatchNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      throw error;
    }
  });

  // Admin-only endpoint to trigger one persisted delivery deterministically.
  router.post('/:id/simulate', deps.requireAuth, deps.requireAdmin, async (req, res) => {
    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId) {
      res.status(400).json({ error: 'Match ID is required.' });
      return;
    }

    if (!deps.simulatorService) {
      res.status(501).json({
        error: 'Not Implemented',
        message: 'Match simulator service is not configured.',
        matchId,
      });
      return;
    }

    try {
      const event = await deps.simulatorService.simulateNextDelivery({
        matchId,
        mode: 'manual',
      });
      if (!event) {
        res.status(409).json({ error: 'Simulator tick skipped.' });
        return;
      }
      res.status(200).json({
        ball: toBallDto(event.ball),
        match: {
          ...event.match,
          updatedAt: event.match.updatedAt.toISOString(),
        },
        overCompleted: event.overCompleted,
        inningsCompleted: event.inningsCompleted,
        matchCompleted: event.matchCompleted,
      });
    } catch (error) {
      if (error instanceof SimulatorMatchNotFoundError) {
        res.status(404).json({ error: error.message });
        return;
      }
      throw error;
    }
  });

  return router;
}

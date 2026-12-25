import { Router, type RequestHandler } from 'express';
import type { MatchRecord, MatchRepository } from '../lib/repositories.js';

function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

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

export function createMatchesRouter(deps: {
  matchRepo: MatchRepository;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}): Router {
  const router = Router();

  // Public read endpoint so spectators can browse live matches before signing in.
  router.get('/', async (_req, res) => {
    const matches = await deps.matchRepo.listMatches();
    res.status(200).json({ matches: matches.map(toMatchSummary) });
  });

  // Admin-only endpoint; simulator engine is scheduled for Milestone 2.
  router.post('/:id/simulate', deps.requireAuth, deps.requireAdmin, (req, res) => {
    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    res.status(501).json({
      error: 'Not Implemented',
      message: 'Match simulator control will be implemented in Milestone 2.',
      matchId,
    });
  });

  return router;
}

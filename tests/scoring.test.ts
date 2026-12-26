import { describe, expect, it } from 'vitest';
import { validateDeliveryParticipants, type MatchRosterPlayer } from '../src/lib/ballValidation.js';
import {
  applyDelivery,
  computeRunRate,
  createInningsState,
  formatOvers,
  generateRealisticDelivery,
  reconstructScoreFromBalls,
  type MinimalBallForScore,
} from '../src/lib/scoring.js';

function makeRoster(): MatchRosterPlayer[] {
  const roster: MatchRosterPlayer[] = [];
  for (let i = 1; i <= 11; i += 1) {
    const num = String(i).padStart(2, '0');
    roster.push({ matchId: 'demo', playerId: `mar-${num}`, teamId: 'team-mar', playingXI: true });
    roster.push({ matchId: 'demo', playerId: `dec-${num}`, teamId: 'team-dec', playingXI: true });
  }
  return roster;
}

describe('Deterministic cricket scoring engine', () => {
  const roster = makeRoster();

  it('formats overs and computes run rate safely including 0 legal balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(27)).toBe('4.3');
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(10, 0)).toBe(0);
    expect(computeRunRate(42, 27)).toBe(9.33);
  });

  it('does not advance legal-ball count on wides and no-balls, but advances on byes/leg-byes', () => {
    let state = createInningsState({
      roster,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      oversPerInnings: 2,
      currentInnings: 1,
      targetRuns: null,
    });

    // Wide (1 run, illegal, strike unchanged)
    let r = applyDelivery({
      state,
      delivery: { runsBat: 0, extrasType: 'wide', extrasRuns: 1, wicket: false },
      homeTeamId: 'team-mar',
      awayTeamId: 'team-dec',
      roster,
      timestampMs: 1000,
    });
    expect(r.ball.legal).toBe(false);
    expect(r.ball.totalRuns).toBe(1);
    expect(r.isFirstBallOfOver).toBe(true);
    expect(r.nextState.legalBalls).toBe(0);
    expect(r.nextState.strikerId).toBe('mar-01');
    state = r.nextState;

    // No-ball + 1 bat run (2 total, illegal, strike swaps)
    r = applyDelivery({
      state,
      delivery: { runsBat: 1, extrasType: 'no_ball', extrasRuns: 1, wicket: false },
      homeTeamId: 'team-mar',
      awayTeamId: 'team-dec',
      roster,
      timestampMs: 2000,
    });
    expect(r.ball.legal).toBe(false);
    expect(r.ball.totalRuns).toBe(2);
    expect(r.ball.ballInOver).toBe(2);
    expect(r.isFirstBallOfOver).toBe(false);
    expect(r.nextState.legalBalls).toBe(0);
    expect(r.nextState.strikerId).toBe('mar-02');
    state = r.nextState;

    // Bye (1 run, legal, strike swaps back)
    r = applyDelivery({
      state,
      delivery: { runsBat: 0, extrasType: 'bye', extrasRuns: 1, wicket: false },
      homeTeamId: 'team-mar',
      awayTeamId: 'team-dec',
      roster,
      timestampMs: 3000,
    });
    expect(r.ball.legal).toBe(true);
    expect(r.ball.runsBat).toBe(0);
    expect(r.nextState.legalBalls).toBe(1);
    expect(r.nextState.strikerId).toBe('mar-01');
    state = r.nextState;

    // Leg-bye (2 runs, legal, strike unchanged)
    r = applyDelivery({
      state,
      delivery: { runsBat: 0, extrasType: 'leg_bye', extrasRuns: 2, wicket: false },
      homeTeamId: 'team-mar',
      awayTeamId: 'team-dec',
      roster,
      timestampMs: 4000,
    });
    expect(r.ball.legal).toBe(true);
    expect(r.nextState.legalBalls).toBe(2);
    expect(r.nextState.runs).toBe(6);
    expect(formatOvers(r.nextState.legalBalls)).toBe('0.2');
    expect(r.nextState.strikerId).toBe('mar-01');
  });

  it('rotates strike on odd runs, ends over after 6 legal balls, and changes bowler', () => {
    let state = createInningsState({
      roster,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      oversPerInnings: 2,
      currentInnings: 1,
      targetRuns: null,
    });
    const openingBowler = state.bowlerId;

    // 1 run, 0, 0, 0, 0, 0 -> after ball 1 striker=mar-02, after over end swap striker=mar-01
    const runsSeq = [1, 0, 0, 0, 0, 0];
    let lastResult = null;
    for (let i = 0; i < runsSeq.length; i += 1) {
      lastResult = applyDelivery({
        state,
        delivery: { runsBat: runsSeq[i]!, extrasType: 'none', extrasRuns: 0, wicket: false },
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        roster,
        timestampMs: 1000 + i,
      });
      state = lastResult.nextState;
    }

    expect(lastResult?.overCompleted).toBe(true);
    expect(lastResult?.completedOverRuns).toBe(1);
    expect(state.over).toBe(2);
    expect(state.legalBalls).toBe(6);
    expect(state.strikerId).toBe('mar-01');
    expect(state.nonStrikerId).toBe('mar-02');
    expect(state.bowlerId).not.toBe(openingBowler);
  });

  it('handles wickets, brings in next batter, transitions innings, and loops with valid participants', () => {
    let state = createInningsState({
      roster,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      oversPerInnings: 1,
      currentInnings: 1,
      targetRuns: null,
    });

    const recorded: MinimalBallForScore[] = [];
    // Score 12 runs in innings 1 across 6 balls (including 1 wicket)
    const inn1Deliveries = [
      { runsBat: 4, extrasType: 'none' as const, extrasRuns: 0, wicket: false },
      { runsBat: 0, extrasType: 'none' as const, extrasRuns: 0, wicket: true, wicketType: 'bowled' },
      { runsBat: 6, extrasType: 'none' as const, extrasRuns: 0, wicket: false },
      { runsBat: 0, extrasType: 'wide' as const, extrasRuns: 1, wicket: false },
      { runsBat: 1, extrasType: 'none' as const, extrasRuns: 0, wicket: false },
      { runsBat: 0, extrasType: 'none' as const, extrasRuns: 0, wicket: false },
      { runsBat: 0, extrasType: 'none' as const, extrasRuns: 0, wicket: false },
    ];

    let last = null;
    for (let i = 0; i < inn1Deliveries.length; i += 1) {
      last = applyDelivery({
        state,
        delivery: inn1Deliveries[i]!,
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        roster,
        timestampMs: 1000 + i * 100,
      });
      validateDeliveryParticipants(
        {
          id: 'demo',
          homeTeamId: 'team-mar',
          awayTeamId: 'team-dec',
          battingTeamId: state.battingTeamId,
          bowlingTeamId: state.bowlingTeamId,
        },
        roster,
        {
          matchId: 'demo',
          strikerId: last.ball.strikerId,
          nonStrikerId: last.ball.nonStrikerId,
          bowlerId: last.ball.bowlerId,
          wicket: last.ball.wicket,
          dismissedPlayerId: last.ball.dismissedPlayerId,
        },
      );
      recorded.push({ ...last.ball, loopNumber: 0 });
      state = last.nextState;
    }

    expect(last?.inningsCompleted).toBe(true);
    expect(last?.matchCompleted).toBe(false);
    expect(state.currentInnings).toBe(2);
    expect(state.battingTeamId).toBe('team-dec');
    expect(state.targetRuns).toBe(13);

    const inn1Score = reconstructScoreFromBalls(recorded, { loopNumber: 0, innings: 1 });
    expect(inn1Score).toEqual({
      runs: 12,
      wickets: 1,
      legalBalls: 6,
      overs: '1.0',
      runRate: 12,
      extrasTotal: 1,
      deliveries: 7,
    });

    // Chase target in innings 2 with three sixes -> match completes immediately and prepares loop 1
    let chaseRes = null;
    for (let i = 0; i < 3; i += 1) {
      chaseRes = applyDelivery({
        state,
        delivery: { runsBat: 6, extrasType: 'none', extrasRuns: 0, wicket: false },
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        roster,
        timestampMs: 5000 + i * 100,
      });
      state = chaseRes.nextState;
    }

    expect(chaseRes?.inningsCompleted).toBe(true);
    expect(chaseRes?.matchCompleted).toBe(true);
    expect(chaseRes?.nextLoopCountDelta).toBe(1);
    expect(state.currentInnings).toBe(1);
    expect(state.battingTeamId).toBe('team-mar');
    expect(state.targetRuns).toBeNull();
    expect(state.runs).toBe(0);
    expect(state.wickets).toBe(0);
    expect(state.legalBalls).toBe(0);
  });

  it('caps an innings at 10 wickets (all out)', () => {
    let state = createInningsState({
      roster,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      oversPerInnings: 20,
      currentInnings: 1,
      targetRuns: null,
    });

    let last = null;
    for (let i = 0; i < 10; i += 1) {
      last = applyDelivery({
        state,
        delivery: { runsBat: 0, extrasType: 'none', extrasRuns: 0, wicket: true, wicketType: 'caught' },
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        roster,
        timestampMs: 1000 + i,
      });
      state = last.nextState;
    }

    expect(last?.inningsCompleted).toBe(true);
    expect(state.currentInnings).toBe(2);
    expect(state.targetRuns).toBe(1);
  });

  it('generates valid realistic deliveries across a complete match loop', () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    let state = createInningsState({
      roster,
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      oversPerInnings: 2,
      currentInnings: 1,
      targetRuns: null,
    });

    let completedMatch = false;
    for (let i = 0; i < 60 && !completedMatch; i += 1) {
      const delivery = generateRealisticDelivery(rng);
      const res = applyDelivery({
        state,
        delivery,
        homeTeamId: 'team-mar',
        awayTeamId: 'team-dec',
        roster,
        timestampMs: 1000 + i * 2500,
      });
      validateDeliveryParticipants(
        {
          id: 'demo',
          homeTeamId: 'team-mar',
          awayTeamId: 'team-dec',
          battingTeamId: state.battingTeamId,
          bowlingTeamId: state.bowlingTeamId,
        },
        roster,
        {
          matchId: 'demo',
          strikerId: res.ball.strikerId,
          nonStrikerId: res.ball.nonStrikerId,
          bowlerId: res.ball.bowlerId,
          wicket: res.ball.wicket,
          dismissedPlayerId: res.ball.dismissedPlayerId,
        },
      );
      if (res.matchCompleted) {
        completedMatch = true;
      }
      state = res.nextState;
    }

    expect(completedMatch).toBe(true);
  });
});

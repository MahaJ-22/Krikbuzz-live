import type { MatchRosterPlayer } from './ballValidation.js';

export type ExtrasTypeValue = 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';

export interface SimulatorState {
  version: 1;
  battingTeamId: string;
  bowlingTeamId: string;
  battingOrder: string[];
  bowlingOrder: string[];
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  nextBatterIndex: number;
  currentBowlerIndex: number;
  over: number; // 1-based current over
  legalBallsInOver: number; // 0..5
  deliveriesInOver: number; // 0..N (includes wides/no-balls)
  overRuns: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  currentInnings: number; // 1 or 2
  targetRuns: number | null;
  oversPerInnings: number;
  lastBallAtMs: number | null;
  lastSummary: string | null;
}

export interface DeliveryInput {
  runsBat: number;
  extrasType: ExtrasTypeValue;
  extrasRuns: number;
  wicket: boolean;
  wicketType?: string | null;
  dismissedRole?: 'striker' | 'non_striker';
}

export interface ComputedBallFields {
  innings: number;
  over: number;
  ballInOver: number;
  legal: boolean;
  runsBat: number;
  extrasType: ExtrasTypeValue;
  extrasRuns: number;
  totalRuns: number;
  wicket: boolean;
  wicketType: string | null;
  dismissedPlayerId: string | null;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
}

export interface DeliveryResult {
  ball: ComputedBallFields;
  nextState: SimulatorState;
  nextLoopCountDelta: 0 | 1;
  overCompleted: boolean;
  completedOverRuns: number | null;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  isFirstBallOfOver: boolean;
  nextStatus: 'live';
  nextBattingTeamId: string;
  nextBowlingTeamId: string;
  nextTargetRuns: number | null;
}

export interface MinimalBallForScore {
  loopNumber: number;
  innings: number;
  legal: boolean;
  runsBat: number;
  extrasType: ExtrasTypeValue;
  extrasRuns: number;
  totalRuns: number;
  wicket: boolean;
}

export interface ReconstructedScore {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extrasTotal: number;
  deliveries: number;
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function buildTeamLineups(
  roster: readonly MatchRosterPlayer[],
  teamId: string,
): { battingOrder: string[]; bowlingOrder: string[] } {
  const xi = roster.filter((p) => p.teamId === teamId && p.playingXI);
  const battingOrder = xi.map((p) => p.playerId);
  if (battingOrder.length < 2) {
    throw new Error(`Team ${teamId} needs at least 2 playing XI players.`);
  }
  // Prefer tail/lower-order players as bowlers (seeded bowling attacks sit at positions 5..11).
  const bowlingOrder =
    battingOrder.length >= 5 ? battingOrder.slice(-5).reverse() : [...battingOrder].reverse();
  return { battingOrder, bowlingOrder };
}

export function createInningsState(params: {
  roster: readonly MatchRosterPlayer[];
  battingTeamId: string;
  bowlingTeamId: string;
  oversPerInnings: number;
  currentInnings: number;
  targetRuns: number | null;
  lastBallAtMs?: number | null;
  lastSummary?: string | null;
}): SimulatorState {
  const batting = buildTeamLineups(params.roster, params.battingTeamId);
  const bowling = buildTeamLineups(params.roster, params.bowlingTeamId);

  return {
    version: 1,
    battingTeamId: params.battingTeamId,
    bowlingTeamId: params.bowlingTeamId,
    battingOrder: batting.battingOrder,
    bowlingOrder: bowling.bowlingOrder,
    strikerId: batting.battingOrder[0]!,
    nonStrikerId: batting.battingOrder[1]!,
    bowlerId: bowling.bowlingOrder[0]!,
    nextBatterIndex: 2,
    currentBowlerIndex: 0,
    over: 1,
    legalBallsInOver: 0,
    deliveriesInOver: 0,
    overRuns: 0,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    currentInnings: params.currentInnings,
    targetRuns: params.targetRuns,
    oversPerInnings: params.oversPerInnings,
    lastBallAtMs: params.lastBallAtMs ?? null,
    lastSummary: params.lastSummary ?? null,
  };
}

export function isValidSimulatorState(value: unknown): value is SimulatorState {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const s = value as Record<string, unknown>;
  return (
    s.version === 1 &&
    typeof s.battingTeamId === 'string' &&
    typeof s.bowlingTeamId === 'string' &&
    Array.isArray(s.battingOrder) &&
    s.battingOrder.length >= 2 &&
    Array.isArray(s.bowlingOrder) &&
    s.bowlingOrder.length >= 1 &&
    typeof s.strikerId === 'string' &&
    typeof s.nonStrikerId === 'string' &&
    typeof s.bowlerId === 'string' &&
    typeof s.over === 'number' &&
    typeof s.legalBallsInOver === 'number' &&
    typeof s.deliveriesInOver === 'number' &&
    typeof s.runs === 'number' &&
    typeof s.wickets === 'number' &&
    typeof s.legalBalls === 'number' &&
    typeof s.currentInnings === 'number' &&
    typeof s.oversPerInnings === 'number'
  );
}

/**
 * Pure deterministic cricket delivery transition engine.
 * - Wides and no-balls do NOT advance legal ball count or over progression.
 * - Byes and leg-byes DO advance legal ball count.
 * - Innings 1 completion transitions immediately to Innings 2 in nextState so the
 *   next simulator tick emits ball 1 of Innings 2 within <= 3 seconds.
 * - Match completion transitions immediately to a fresh loop (loopCount + 1) while
 *   leaving monotonic Ball.seq untouched.
 */
export function applyDelivery(params: {
  state: SimulatorState;
  delivery: DeliveryInput;
  homeTeamId: string;
  awayTeamId: string;
  roster: readonly MatchRosterPlayer[];
  timestampMs: number;
}): DeliveryResult {
  const { state, delivery, homeTeamId, awayTeamId, roster, timestampMs } = params;
  const isLegal = delivery.extrasType !== 'wide' && delivery.extrasType !== 'no_ball';
  const runsBat =
    delivery.extrasType === 'wide' ||
    delivery.extrasType === 'bye' ||
    delivery.extrasType === 'leg_bye'
      ? 0
      : delivery.runsBat;
  const extrasRuns = delivery.extrasType === 'none' ? 0 : delivery.extrasRuns;

  if (runsBat < 0 || extrasRuns < 0) {
    throw new Error('Runs and extras cannot be negative.');
  }
  if ((delivery.extrasType === 'wide' || delivery.extrasType === 'no_ball') && extrasRuns < 1) {
    throw new Error(`${delivery.extrasType} must include at least 1 extra run.`);
  }
  if ((delivery.extrasType === 'bye' || delivery.extrasType === 'leg_bye') && extrasRuns < 1) {
    throw new Error(`${delivery.extrasType} must include at least 1 extra run.`);
  }

  const totalRuns = runsBat + extrasRuns;
  const isFirstBallOfOver = state.deliveriesInOver === 0;
  const ballInOver = state.deliveriesInOver + 1;

  const dismissedPlayerId = delivery.wicket
    ? delivery.dismissedRole === 'non_striker'
      ? state.nonStrikerId
      : state.strikerId
    : null;

  const ball: ComputedBallFields = {
    innings: state.currentInnings,
    over: state.over,
    ballInOver,
    legal: isLegal,
    runsBat,
    extrasType: delivery.extrasType,
    extrasRuns,
    totalRuns,
    wicket: delivery.wicket,
    wicketType: delivery.wicket ? (delivery.wicketType ?? 'caught') : null,
    dismissedPlayerId,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.bowlerId,
  };

  let strikerId = state.strikerId;
  let nonStrikerId = state.nonStrikerId;
  let nextBatterIndex = state.nextBatterIndex;
  const runs = state.runs + totalRuns;
  const wickets = state.wickets + (delivery.wicket ? 1 : 0);
  const legalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const legalBallsInOver = state.legalBallsInOver + (isLegal ? 1 : 0);
  const deliveriesInOver = state.deliveriesInOver + 1;
  let overRuns = state.overRuns + totalRuns;

  // Strike rotation from runs completed on this delivery.
  const runsForStrikeRotation =
    delivery.extrasType === 'wide'
      ? extrasRuns - 1
      : delivery.extrasType === 'no_ball'
        ? runsBat
        : totalRuns;
  if (runsForStrikeRotation % 2 === 1) {
    [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
  }

  // Bring in new batter if a wicket fell and batters remain.
  const maxWickets = Math.min(10, state.battingOrder.length - 1);
  if (delivery.wicket && wickets < maxWickets) {
    const incomingBatter = state.battingOrder[nextBatterIndex];
    if (incomingBatter) {
      if (dismissedPlayerId === strikerId) {
        strikerId = incomingBatter;
      } else if (dismissedPlayerId === nonStrikerId) {
        nonStrikerId = incomingBatter;
      } else if (dismissedPlayerId === state.strikerId) {
        strikerId = incomingBatter;
      } else {
        nonStrikerId = incomingBatter;
      }
      nextBatterIndex += 1;
    }
  }

  const maxLegalBalls = state.oversPerInnings * 6;
  const targetChased =
    state.currentInnings === 2 && state.targetRuns !== null && runs >= state.targetRuns;
  const allOut = wickets >= maxWickets;
  const oversFinished = legalBalls >= maxLegalBalls;
  const inningsCompleted = targetChased || allOut || oversFinished;

  let overCompleted = false;
  let completedOverRuns: number | null = null;
  let over = state.over;
  let nextLegalBallsInOver = legalBallsInOver;
  let nextDeliveriesInOver = deliveriesInOver;
  let currentBowlerIndex = state.currentBowlerIndex;
  let bowlerId = state.bowlerId;

  if (isLegal && legalBallsInOver === 6) {
    overCompleted = true;
    completedOverRuns = overRuns;
    overRuns = 0;
    nextLegalBallsInOver = 0;
    nextDeliveriesInOver = 0;
    over = state.over + 1;

    if (!inningsCompleted) {
      // End-of-over strike rotation and bowler change.
      [strikerId, nonStrikerId] = [nonStrikerId, strikerId];
      if (state.bowlingOrder.length > 1) {
        currentBowlerIndex = (state.currentBowlerIndex + 1) % state.bowlingOrder.length;
        bowlerId = state.bowlingOrder[currentBowlerIndex]!;
      }
    }
  } else if (inningsCompleted) {
    // Partial over ended due to all-out or chase victory.
    overCompleted = true;
    completedOverRuns = overRuns;
  }

  if (!inningsCompleted) {
    return {
      ball,
      nextState: {
        ...state,
        strikerId,
        nonStrikerId,
        bowlerId,
        nextBatterIndex,
        currentBowlerIndex,
        over,
        legalBallsInOver: nextLegalBallsInOver,
        deliveriesInOver: nextDeliveriesInOver,
        overRuns,
        runs,
        wickets,
        legalBalls,
        lastBallAtMs: timestampMs,
      },
      nextLoopCountDelta: 0,
      overCompleted,
      completedOverRuns,
      inningsCompleted: false,
      matchCompleted: false,
      isFirstBallOfOver,
      nextStatus: 'live',
      nextBattingTeamId: state.battingTeamId,
      nextBowlingTeamId: state.bowlingTeamId,
      nextTargetRuns: state.targetRuns,
    };
  }

  if (state.currentInnings === 1) {
    const targetRuns = runs + 1;
    const nextState = createInningsState({
      roster,
      battingTeamId: state.bowlingTeamId,
      bowlingTeamId: state.battingTeamId,
      oversPerInnings: state.oversPerInnings,
      currentInnings: 2,
      targetRuns,
      lastBallAtMs: timestampMs,
      lastSummary: `Innings 1 finished: ${runs}/${wickets} (${formatOvers(legalBalls)}). Target ${targetRuns}.`,
    });
    return {
      ball,
      nextState,
      nextLoopCountDelta: 0,
      overCompleted,
      completedOverRuns,
      inningsCompleted: true,
      matchCompleted: false,
      isFirstBallOfOver,
      nextStatus: 'live',
      nextBattingTeamId: nextState.battingTeamId,
      nextBowlingTeamId: nextState.bowlingTeamId,
      nextTargetRuns: targetRuns,
    };
  }

  // Innings 2 completed: prepare fresh loop immediately (gap stays <= 3s, seq stays monotonic).
  const resultSummary = targetChased
    ? `Chased target ${state.targetRuns}: ${runs}/${wickets} (${formatOvers(legalBalls)}).`
    : `Defended target ${state.targetRuns}: finished ${runs}/${wickets} (${formatOvers(legalBalls)}).`;
  const nextState = createInningsState({
    roster,
    battingTeamId: homeTeamId,
    bowlingTeamId: awayTeamId,
    oversPerInnings: state.oversPerInnings,
    currentInnings: 1,
    targetRuns: null,
    lastBallAtMs: timestampMs,
    lastSummary: resultSummary,
  });

  return {
    ball,
    nextState,
    nextLoopCountDelta: 1,
    overCompleted,
    completedOverRuns,
    inningsCompleted: true,
    matchCompleted: true,
    isFirstBallOfOver,
    nextStatus: 'live',
    nextBattingTeamId: homeTeamId,
    nextBowlingTeamId: awayTeamId,
    nextTargetRuns: null,
  };
}

/**
 * Deterministically reconstructs an innings score from persisted Ball rows.
 */
export function reconstructScoreFromBalls(
  balls: readonly MinimalBallForScore[],
  filter?: { loopNumber: number; innings: number },
): ReconstructedScore {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extrasTotal = 0;
  let deliveries = 0;

  for (const ball of balls) {
    if (filter && (ball.loopNumber !== filter.loopNumber || ball.innings !== filter.innings)) {
      continue;
    }
    runs += ball.totalRuns;
    extrasTotal += ball.extrasRuns;
    if (ball.wicket) {
      wickets += 1;
    }
    if (ball.legal) {
      legalBalls += 1;
    }
    deliveries += 1;
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    extrasTotal,
    deliveries,
  };
}

const WICKET_TYPES = ['bowled', 'caught', 'lbw', 'caught', 'stumped', 'run_out'] as const;

export function generateRealisticDelivery(rng: () => number = Math.random): DeliveryInput {
  const roll = rng();

  if (roll < 0.28) {
    return { runsBat: 0, extrasType: 'none', extrasRuns: 0, wicket: false };
  }
  if (roll < 0.56) {
    return { runsBat: 1, extrasType: 'none', extrasRuns: 0, wicket: false };
  }
  if (roll < 0.67) {
    return { runsBat: 2, extrasType: 'none', extrasRuns: 0, wicket: false };
  }
  if (roll < 0.69) {
    return { runsBat: 3, extrasType: 'none', extrasRuns: 0, wicket: false };
  }
  if (roll < 0.80) {
    return { runsBat: 4, extrasType: 'none', extrasRuns: 0, wicket: false };
  }
  if (roll < 0.86) {
    return { runsBat: 6, extrasType: 'none', extrasRuns: 0, wicket: false };
  }
  if (roll < 0.90) {
    return { runsBat: 0, extrasType: 'wide', extrasRuns: 1, wicket: false };
  }
  if (roll < 0.925) {
    const noBallBat = rng() < 0.5 ? 0 : rng() < 0.8 ? 1 : 4;
    return { runsBat: noBallBat, extrasType: 'no_ball', extrasRuns: 1, wicket: false };
  }
  if (roll < 0.945) {
    return {
      runsBat: 0,
      extrasType: rng() < 0.5 ? 'bye' : 'leg_bye',
      extrasRuns: 1,
      wicket: false,
    };
  }

  const wicketType = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)] ?? 'caught';
  return {
    runsBat: 0,
    extrasType: 'none',
    extrasRuns: 0,
    wicket: true,
    wicketType,
    dismissedRole: wicketType === 'run_out' && rng() < 0.4 ? 'non_striker' : 'striker',
  };
}

import type { Prisma, PrismaClient } from '@prisma/client';
import { validateDeliveryParticipants, type MatchRosterPlayer } from './ballValidation.js';
import { scoreUnscoredPredictionsTx } from './predictions.js';
import {
  applyDelivery,
  computeRunRate,
  createInningsState,
  formatOvers,
  generateRealisticDelivery,
  isValidSimulatorState,
  type DeliveryInput,
  type ExtrasTypeValue,
  type SimulatorState,
} from './scoring.js';

export interface PersistedBallRecord {
  id: string;
  matchId: string;
  seq: number;
  loopNumber: number;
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
  commentary: string | null;
  timestamp: Date;
}

export interface SimulatedMatchSnapshot {
  id: string;
  status: 'scheduled' | 'live' | 'innings_break' | 'completed';
  currentInnings: number;
  nextSeq: number;
  loopCount: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  targetRuns: number | null;
  battingTeamId: string | null;
  bowlingTeamId: string | null;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  updatedAt: Date;
}

export interface CommitBallEvent {
  ball: PersistedBallRecord;
  match: SimulatedMatchSnapshot;
  overCompleted: boolean;
  completedOverRuns: number | null;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  isFirstBallOfOver: boolean;
  predictionsScored?: number;
  skipped?: boolean;
}

export class SimulatorMatchNotFoundError extends Error {
  constructor(matchId: string) {
    super(`Match not found: ${matchId}`);
    this.name = 'SimulatorMatchNotFoundError';
  }
}

export interface MatchSimulatorService {
  simulateNextDelivery(params: {
    matchId: string;
    delivery?: DeliveryInput;
    mode: 'auto' | 'manual';
    minIntervalMs?: number;
  }): Promise<CommitBallEvent | null>;
}

interface LockedMatchRow {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  battingTeamId: string | null;
  bowlingTeamId: string | null;
  oversPerInnings: number;
  status: 'scheduled' | 'live' | 'innings_break' | 'completed';
  currentInnings: number;
  nextSeq: number;
  loopCount: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  targetRuns: number | null;
  simulatorState: unknown;
}

/**
 * Creates a PostgreSQL-backed simulator service.
 *
 * Concurrency & single-writer guarantee (PgBouncer/Neon pooler-safe):
 * - Every delivery runs inside a single DB transaction using `SELECT ... FOR UPDATE`
 *   on the Match row, so even if multiple app instances tick simultaneously, seq allocation
 *   and state transitions are strictly serialized.
 * - For `mode: 'auto'`, if another writer committed a ball within `minIntervalMs`, this
 *   tick exits cleanly without inserting a duplicate delivery.
 * - `onBallCommitted` is invoked strictly AFTER the DB transaction commits so WS fan-out
 *   never exposes uncommitted data and AI commentary never blocks persistence.
 */
export function createPrismaSimulatorService(
  prisma: PrismaClient,
  options?: {
    rng?: () => number;
    now?: () => number;
    onBallCommitted?: (event: CommitBallEvent) => void;
  },
): MatchSimulatorService {
  const rng = options?.rng ?? Math.random;
  const now = options?.now ?? (() => Date.now());
  const onBallCommitted = options?.onBallCommitted;

  return {
    async simulateNextDelivery({ matchId, delivery, mode, minIntervalMs = 0 }) {
      const committed = await prisma.$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<LockedMatchRow[]>`
            SELECT
              id,
              "homeTeamId",
              "awayTeamId",
              "battingTeamId",
              "bowlingTeamId",
              "oversPerInnings",
              status,
              "currentInnings",
              "nextSeq",
              "loopCount",
              runs,
              wickets,
              "legalBalls",
              "targetRuns",
              "simulatorState"
            FROM "Match"
            WHERE id = ${matchId}
            FOR UPDATE
          `;
          const match = rows[0];
          if (!match) {
            throw new SimulatorMatchNotFoundError(matchId);
          }

          const timestampMs = now();
          const currentStateCandidate = match.simulatorState;

          // Guard against multiple automated simulator instances double-emitting.
          if (
            mode === 'auto' &&
            minIntervalMs > 0 &&
            isValidSimulatorState(currentStateCandidate) &&
            currentStateCandidate.lastBallAtMs !== null &&
            timestampMs - currentStateCandidate.lastBallAtMs < minIntervalMs
          ) {
            return null;
          }

          const rosterRows = await tx.matchPlayer.findMany({
            where: { matchId: match.id, playingXI: true },
            orderBy: [{ teamId: 'asc' }, { battingOrder: 'asc' }, { playerId: 'asc' }],
            select: {
              matchId: true,
              playerId: true,
              teamId: true,
              playingXI: true,
            },
          });
          const roster: MatchRosterPlayer[] = rosterRows;

          const battingTeamId = match.battingTeamId ?? match.homeTeamId;
          const bowlingTeamId = match.bowlingTeamId ?? match.awayTeamId;

          const state: SimulatorState = isValidSimulatorState(currentStateCandidate)
            ? currentStateCandidate
            : createInningsState({
                roster,
                battingTeamId,
                bowlingTeamId,
                oversPerInnings: match.oversPerInnings,
                currentInnings: match.currentInnings || 1,
                targetRuns: match.targetRuns,
                lastBallAtMs: null,
              });

          const chosenDelivery = delivery ?? generateRealisticDelivery(rng);
          const result = applyDelivery({
            state,
            delivery: chosenDelivery,
            homeTeamId: match.homeTeamId,
            awayTeamId: match.awayTeamId,
            roster,
            timestampMs,
          });

          validateDeliveryParticipants(
            {
              id: match.id,
              homeTeamId: match.homeTeamId,
              awayTeamId: match.awayTeamId,
              battingTeamId: state.battingTeamId,
              bowlingTeamId: state.bowlingTeamId,
            },
            roster,
            {
              matchId: match.id,
              strikerId: result.ball.strikerId,
              nonStrikerId: result.ball.nonStrikerId,
              bowlerId: result.ball.bowlerId,
              wicket: result.ball.wicket,
              dismissedPlayerId: result.ball.dismissedPlayerId,
            },
          );

          const seq = match.nextSeq;
          const loopNumber = match.loopCount;
          const timestamp = new Date(timestampMs);

          const insertedBall = await tx.ball.create({
            data: {
              matchId: match.id,
              seq,
              loopNumber,
              innings: result.ball.innings,
              over: result.ball.over,
              ballInOver: result.ball.ballInOver,
              legal: result.ball.legal,
              runsBat: result.ball.runsBat,
              extrasType: result.ball.extrasType,
              extrasRuns: result.ball.extrasRuns,
              totalRuns: result.ball.totalRuns,
              wicket: result.ball.wicket,
              wicketType: result.ball.wicketType,
              dismissedPlayerId: result.ball.dismissedPlayerId,
              strikerId: result.ball.strikerId,
              nonStrikerId: result.ball.nonStrikerId,
              bowlerId: result.ball.bowlerId,
              commentary: null, // AI commentary is strictly async, outside critical path.
              timestamp,
            },
          });

          const updatedMatch = await tx.match.update({
            where: { id: match.id },
            data: {
              status: result.nextStatus,
              currentInnings: result.nextState.currentInnings,
              nextSeq: seq + 1,
              loopCount: loopNumber + result.nextLoopCountDelta,
              battingTeamId: result.nextBattingTeamId,
              bowlingTeamId: result.nextBowlingTeamId,
              runs: result.nextState.runs,
              wickets: result.nextState.wickets,
              legalBalls: result.nextState.legalBalls,
              targetRuns: result.nextTargetRuns,
              simulatorState: result.nextState as unknown as Prisma.InputJsonValue,
              startedAt: match.status === 'scheduled' ? timestamp : undefined,
            },
            select: {
              id: true,
              status: true,
              currentInnings: true,
              nextSeq: true,
              loopCount: true,
              runs: true,
              wickets: true,
              legalBalls: true,
              targetRuns: true,
              battingTeamId: true,
              bowlingTeamId: true,
              updatedAt: true,
            },
          });

          // Atomically score predictions in the same transaction when this over completes.
          let predictionsScored = 0;
          if (result.overCompleted && result.completedOverRuns !== null) {
            predictionsScored = await scoreUnscoredPredictionsTx(tx, {
              matchId: match.id,
              loopNumber,
              innings: result.ball.innings,
              over: result.ball.over,
              actualRuns: result.completedOverRuns,
              scoredAt: timestamp,
            });
          }

          const event: CommitBallEvent = {
            ball: insertedBall,
            match: {
              ...updatedMatch,
              overs: formatOvers(updatedMatch.legalBalls),
              runRate: computeRunRate(updatedMatch.runs, updatedMatch.legalBalls),
              strikerId: result.nextState.strikerId,
              nonStrikerId: result.nextState.nonStrikerId,
              bowlerId: result.nextState.bowlerId,
            },
            overCompleted: result.overCompleted,
            completedOverRuns: result.completedOverRuns,
            inningsCompleted: result.inningsCompleted,
            matchCompleted: result.matchCompleted,
            isFirstBallOfOver: result.isFirstBallOfOver,
            predictionsScored,
          };

          return event;
        },
        { maxWait: 5000, timeout: 10000 },
      );

      if (committed && onBallCommitted) {
        try {
          onBallCommitted(committed);
        } catch (err) {
          console.error(
            'Post-commit ball hook error:',
            err instanceof Error ? err.message : 'Unknown error',
          );
        }
      }

      return committed;
    },
  };
}

export interface DemoSimulatorRunner {
  start(): void;
  stop(): Promise<void>;
  isRunning(): boolean;
}

/**
 * Perpetual single-match simulator loop that guarantees a delivery attempt
 * at least every `intervalMs` (<= 3000ms for the demo match contract) with no
 * overlapping ticks in the same process and clean graceful shutdown.
 */
export function createDemoSimulatorRunner(params: {
  matchId: string;
  intervalMs: number;
  service: MatchSimulatorService;
  onError?: (error: unknown) => void;
}): DemoSimulatorRunner {
  const intervalMs = Math.min(Math.max(params.intervalMs, 250), 3000);
  const minIntervalMs = Math.floor(intervalMs * 0.5);
  let timer: NodeJS.Timeout | undefined;
  let running = false;
  let inFlight: Promise<void> | null = null;

  function scheduleNext(delayMs: number) {
    if (!running) {
      return;
    }
    timer = setTimeout(() => {
      void tick();
    }, Math.max(0, delayMs));
    timer.unref?.();
  }

  async function tick() {
    if (!running || inFlight) {
      return;
    }
    const tickStartedAt = Date.now();
    inFlight = (async () => {
      try {
        await params.service.simulateNextDelivery({
          matchId: params.matchId,
          mode: 'auto',
          minIntervalMs,
        });
      } catch (error) {
        if (params.onError) {
          params.onError(error);
        } else {
          console.error(
            `Simulator tick error (${params.matchId}):`,
            error instanceof Error ? error.message : 'Unknown error',
          );
        }
      } finally {
        inFlight = null;
      }
    })();
    await inFlight;
    const elapsed = Date.now() - tickStartedAt;
    scheduleNext(Math.max(0, intervalMs - elapsed));
  }

  return {
    start() {
      if (running) {
        return;
      }
      running = true;
      scheduleNext(0);
    },
    async stop() {
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (inFlight) {
        await inFlight;
      }
    },
    isRunning() {
      return running;
    },
  };
}

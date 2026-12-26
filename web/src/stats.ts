import type { BallDto } from './types';

export interface BatterStats {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  playerId: string;
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface PlayerMeta {
  id: string;
  name: string;
  role: 'batter' | 'bowler' | 'all_rounder' | 'wicketkeeper';
  teamId: 'team-mar' | 'team-dec';
}

export const KNOWN_PLAYERS: Record<string, PlayerMeta> = {
  'mar-01': { id: 'mar-01', name: 'Aarav Kulkarni', role: 'batter', teamId: 'team-mar' },
  'mar-02': { id: 'mar-02', name: 'Rohan Menon', role: 'batter', teamId: 'team-mar' },
  'mar-03': { id: 'mar-03', name: 'Vikram Deshmukh', role: 'batter', teamId: 'team-mar' },
  'mar-04': { id: 'mar-04', name: 'Siddharth Rao', role: 'wicketkeeper', teamId: 'team-mar' },
  'mar-05': { id: 'mar-05', name: 'Karan Nair', role: 'all_rounder', teamId: 'team-mar' },
  'mar-06': { id: 'mar-06', name: 'Devansh Joshi', role: 'all_rounder', teamId: 'team-mar' },
  'mar-07': { id: 'mar-07', name: 'Nikhil Shetty', role: 'batter', teamId: 'team-mar' },
  'mar-08': { id: 'mar-08', name: 'Pranav Iyer', role: 'bowler', teamId: 'team-mar' },
  'mar-09': { id: 'mar-09', name: 'Arjun Salvi', role: 'bowler', teamId: 'team-mar' },
  'mar-10': { id: 'mar-10', name: 'Harshil Patel', role: 'bowler', teamId: 'team-mar' },
  'mar-11': { id: 'mar-11', name: 'Tanmay Ghosh', role: 'bowler', teamId: 'team-mar' },
  'dec-01': { id: 'dec-01', name: 'Kabir Reddy', role: 'batter', teamId: 'team-dec' },
  'dec-02': { id: 'dec-02', name: 'Ishaan Verma', role: 'batter', teamId: 'team-dec' },
  'dec-03': { id: 'dec-03', name: 'Anirudh Shah', role: 'batter', teamId: 'team-dec' },
  'dec-04': { id: 'dec-04', name: 'Sameer Qureshi', role: 'wicketkeeper', teamId: 'team-dec' },
  'dec-05': { id: 'dec-05', name: 'Aditya Chavan', role: 'all_rounder', teamId: 'team-dec' },
  'dec-06': { id: 'dec-06', name: 'Raghav Bhat', role: 'all_rounder', teamId: 'team-dec' },
  'dec-07': { id: 'dec-07', name: 'Varun Malhotra', role: 'batter', teamId: 'team-dec' },
  'dec-08': { id: 'dec-08', name: 'Zaid Siddiqui', role: 'bowler', teamId: 'team-dec' },
  'dec-09': { id: 'dec-09', name: 'Kunal Pawar', role: 'bowler', teamId: 'team-dec' },
  'dec-10': { id: 'dec-10', name: 'Mayank Tiwari', role: 'bowler', teamId: 'team-dec' },
  'dec-11': { id: 'dec-11', name: 'Yashwant Gowda', role: 'bowler', teamId: 'team-dec' },
};

export function getPlayerName(id: string | null | undefined): string {
  if (!id) return 'Player';
  return KNOWN_PLAYERS[id]?.name ?? id;
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeLiveScorecard(balls: readonly BallDto[], loopNumber: number, innings: number) {
  const scoped = balls.filter((b) => b.loopNumber === loopNumber && b.innings === innings);
  const batMap = new Map<string, BatterStats>();
  const bowlMap = new Map<string, BowlerStats>();
  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  for (const b of scoped) {
    totalRuns += b.totalRuns;
    if (b.legal) legalBalls += 1;
    if (b.wicket) wickets += 1;
    extras.total += b.extrasRuns;
    if (b.extrasType === 'wide') extras.wides += b.extrasRuns;
    if (b.extrasType === 'no_ball') extras.noBalls += b.extrasRuns;
    if (b.extrasType === 'bye') extras.byes += b.extrasRuns;
    if (b.extrasType === 'leg_bye') extras.legByes += b.extrasRuns;

    const bat = batMap.get(b.strikerId) ?? {
      playerId: b.strikerId,
      name: getPlayerName(b.strikerId),
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      out: false,
      dismissal: null,
    };
    bat.runs += b.runsBat;
    if (b.extrasType !== 'wide') bat.balls += 1;
    if (b.runsBat === 4) bat.fours += 1;
    if (b.runsBat === 6) bat.sixes += 1;
    bat.strikeRate = bat.balls > 0 ? Number(((bat.runs / bat.balls) * 100).toFixed(1)) : 0;
    batMap.set(b.strikerId, bat);

    if (b.wicket && b.dismissedPlayerId) {
      const dismissed = batMap.get(b.dismissedPlayerId) ?? {
        playerId: b.dismissedPlayerId,
        name: getPlayerName(b.dismissedPlayerId),
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
      };
      dismissed.out = true;
      dismissed.dismissal = `${(b.wicketType ?? 'out').replace('_', ' ')} b ${getPlayerName(b.bowlerId)}`;
      batMap.set(b.dismissedPlayerId, dismissed);
    }

    const bowl = bowlMap.get(b.bowlerId) ?? {
      playerId: b.bowlerId,
      name: getPlayerName(b.bowlerId),
      legalBalls: 0,
      overs: '0.0',
      runsConceded: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
      economy: 0,
    };
    if (b.legal) bowl.legalBalls += 1;
    if (b.extrasType !== 'bye' && b.extrasType !== 'leg_bye') bowl.runsConceded += b.totalRuns;
    if (b.wicket && b.wicketType !== 'run_out') bowl.wickets += 1;
    if (b.extrasType === 'wide') bowl.wides += b.extrasRuns;
    if (b.extrasType === 'no_ball') bowl.noBalls += b.extrasRuns;
    bowl.overs = formatOvers(bowl.legalBalls);
    bowl.economy = bowl.legalBalls > 0 ? Number(((bowl.runsConceded * 6) / bowl.legalBalls).toFixed(2)) : 0;
    bowlMap.set(b.bowlerId, bowl);
  }

  return {
    batters: [...batMap.values()],
    bowlers: [...bowlMap.values()],
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    extras,
    deliveries: scoped.length,
  };
}

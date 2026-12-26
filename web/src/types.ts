export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface TeamSummary {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  crestCode: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  venue: string;
  status: 'scheduled' | 'live' | 'innings_break' | 'completed';
  oversPerInnings: number;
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
  homeTeam: TeamSummary;
  awayTeam: TeamSummary;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface BallDto {
  id: string;
  matchId: string;
  seq: number;
  loopNumber: number;
  innings: number;
  over: number;
  ballInOver: number;
  legal: boolean;
  runsBat: number;
  extrasType: 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';
  extrasRuns: number;
  totalRuns: number;
  wicket: boolean;
  wicketType: string | null;
  dismissedPlayerId: string | null;
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  commentary: string | null;
  timestamp: string;
}

export interface MatchScoreSnapshot {
  id: string;
  status: string;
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
  updatedAt: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionDto {
  id: string;
  matchId: string;
  loopNumber: number;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  scoredPredictions: number;
  exactHits: number;
}

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  moderationStatus: 'approved' | 'fallback_allowed';
  createdAt: string;
}

export type WsConnectionState = 'connecting' | 'replaying' | 'live' | 'reconnecting' | 'offline';

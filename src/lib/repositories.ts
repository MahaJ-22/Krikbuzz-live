import type { PrismaClient } from '@prisma/client';
import type { UserRecord, UserRole } from './auth.js';
import type { PersistedBallRecord } from './simulator.js';

export interface CreateUserInput {
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  create(input: CreateUserInput): Promise<UserRecord>;
}

export interface TeamSummary {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  crestCode: string;
}

export interface MatchRecord {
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
  targetRuns: number | null;
  battingTeamId: string | null;
  bowlingTeamId: string | null;
  homeTeam: TeamSummary;
  awayTeam: TeamSummary;
  startedAt: Date | null;
  completedAt: Date | null;
  updatedAt: Date;
}

export interface MatchRepository {
  listMatches(): Promise<MatchRecord[]>;
  findMatchById(id: string): Promise<MatchRecord | null>;
}

export interface BallRepository {
  findBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<PersistedBallRecord[]>;
}

export class DuplicateEmailError extends Error {
  constructor() {
    super('An account with this email already exists.');
    this.name = 'DuplicateEmailError';
  }
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

export function createPrismaUserRepository(prisma: PrismaClient): UserRepository {
  return {
    findByEmail(email) {
      return prisma.user.findUnique({ where: { email } });
    },
    findById(id) {
      return prisma.user.findUnique({ where: { id } });
    },
    async create(input) {
      try {
        return await prisma.user.create({
          data: {
            email: input.email,
            passwordHash: input.passwordHash,
            name: input.name,
            role: input.role,
          },
        });
      } catch (error) {
        if (isPrismaUniqueViolation(error)) {
          throw new DuplicateEmailError();
        }
        throw error;
      }
    },
  };
}

export function createPrismaMatchRepository(prisma: PrismaClient): MatchRepository {
  const selectMatch = {
    id: true,
    title: true,
    venue: true,
    status: true,
    oversPerInnings: true,
    currentInnings: true,
    nextSeq: true,
    loopCount: true,
    runs: true,
    wickets: true,
    legalBalls: true,
    targetRuns: true,
    battingTeamId: true,
    bowlingTeamId: true,
    homeTeam: {
      select: {
        id: true,
        name: true,
        shortName: true,
        primaryColor: true,
        secondaryColor: true,
        crestCode: true,
      },
    },
    awayTeam: {
      select: {
        id: true,
        name: true,
        shortName: true,
        primaryColor: true,
        secondaryColor: true,
        crestCode: true,
      },
    },
    startedAt: true,
    completedAt: true,
    updatedAt: true,
  } as const;

  return {
    listMatches() {
      return prisma.match.findMany({
        select: selectMatch,
        orderBy: [{ createdAt: 'asc' }],
      });
    },
    findMatchById(id) {
      return prisma.match.findUnique({
        where: { id },
        select: selectMatch,
      });
    },
  };
}

export function createPrismaBallRepository(prisma: PrismaClient): BallRepository {
  return {
    findBallsSince(matchId, sinceSeq, limit = 500) {
      return prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: sinceSeq },
        },
        orderBy: { seq: 'asc' },
        take: limit,
        select: {
          id: true,
          matchId: true,
          seq: true,
          loopNumber: true,
          innings: true,
          over: true,
          ballInOver: true,
          legal: true,
          runsBat: true,
          extrasType: true,
          extrasRuns: true,
          totalRuns: true,
          wicket: true,
          wicketType: true,
          dismissedPlayerId: true,
          strikerId: true,
          nonStrikerId: true,
          bowlerId: true,
          commentary: true,
          timestamp: true,
        },
      });
    },
  };
}

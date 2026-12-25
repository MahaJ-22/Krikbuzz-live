import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { hashPassword, signAccessToken, type UserRecord } from '../src/lib/auth.js';
import {
  DuplicateEmailError,
  type CreateUserInput,
  type MatchRecord,
  type MatchRepository,
  type UserRepository,
} from '../src/lib/repositories.js';

export const TEST_JWT_SECRET = 'test-only-jwt-secret-key-do-not-use-in-prod-123456';

export function createInMemoryUserRepo(): UserRepository & { users: UserRecord[] } {
  const users: UserRecord[] = [];
  return {
    users,
    async findByEmail(email) {
      return users.find((u) => u.email === email) ?? null;
    },
    async findById(id) {
      return users.find((u) => u.id === id) ?? null;
    },
    async create(input: CreateUserInput) {
      if (users.some((u) => u.email === input.email)) {
        throw new DuplicateEmailError();
      }
      const record: UserRecord = {
        id: crypto.randomUUID(),
        email: input.email,
        passwordHash: input.passwordHash,
        name: input.name,
        role: input.role,
        createdAt: new Date(),
      };
      users.push(record);
      return record;
    },
  };
}

export function createSampleDemoMatch(): MatchRecord {
  const now = new Date('2026-12-24T17:00:00.000Z');
  return {
    id: 'demo',
    title: 'Coastal Mariners vs Deccan Strikers',
    venue: 'Bayview Cricket Arena',
    status: 'live',
    oversPerInnings: 20,
    currentInnings: 1,
    nextSeq: 1,
    loopCount: 0,
    runs: 42,
    wickets: 1,
    legalBalls: 27,
    targetRuns: null,
    battingTeamId: 'team-mar',
    bowlingTeamId: 'team-dec',
    homeTeam: {
      id: 'team-mar',
      name: 'Coastal Mariners',
      shortName: 'MAR',
      primaryColor: '#0E7490',
      secondaryColor: '#F59E0B',
      crestCode: 'ANCHOR_STAR',
    },
    awayTeam: {
      id: 'team-dec',
      name: 'Deccan Strikers',
      shortName: 'DEC',
      primaryColor: '#B91C1C',
      secondaryColor: '#FDE68A',
      crestCode: 'SUN_BLADE',
    },
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
}

export function createInMemoryMatchRepo(initial: MatchRecord[] = [createSampleDemoMatch()]): MatchRepository {
  const matches = [...initial];
  return {
    async listMatches() {
      return matches;
    },
    async findMatchById(id) {
      return matches.find((m) => m.id === id) ?? null;
    },
  };
}

export function createTestContext(matches?: MatchRecord[]) {
  const userRepo = createInMemoryUserRepo();
  const matchRepo = createInMemoryMatchRepo(matches);
  const app = createApp({
    userRepo,
    matchRepo,
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresIn: '1h',
    corsOrigin: 'http://localhost:5173',
  });

  async function seedUser(options: { email: string; password: string; name: string; role: 'fan' | 'admin' }) {
    const passwordHash = await hashPassword(options.password);
    const user = await userRepo.create({
      email: options.email.toLowerCase(),
      passwordHash,
      name: options.name,
      role: options.role,
    });
    const token = signAccessToken(user, TEST_JWT_SECRET, '1h');
    return { user, token };
  }

  return { app, userRepo, matchRepo, seedUser };
}

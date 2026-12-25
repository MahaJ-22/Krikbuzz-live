import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient, MatchStatus } from '@prisma/client';
import { seedConfiguredAccounts, type SeedUserStore } from './seedAccounts.js';

const prisma = new PrismaClient();

const DEMO_MATCH_ID = 'demo';

const TEAMS = [
  {
    id: 'team-mar',
    name: 'Coastal Mariners',
    shortName: 'MAR',
    primaryColor: '#0E7490',
    secondaryColor: '#F59E0B',
    crestCode: 'ANCHOR_STAR',
  },
  {
    id: 'team-dec',
    name: 'Deccan Strikers',
    shortName: 'DEC',
    primaryColor: '#B91C1C',
    secondaryColor: '#FDE68A',
    crestCode: 'SUN_BLADE',
  },
] as const;

const MARINERS_PLAYERS = [
  { id: 'mar-01', name: 'Aarav Kulkarni', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'mar-02', name: 'Rohan Menon', role: 'batter', battingStyle: 'LHB', bowlingStyle: null },
  { id: 'mar-03', name: 'Vikram Deshmukh', role: 'batter', battingStyle: 'RHB', bowlingStyle: 'RM' },
  { id: 'mar-04', name: 'Siddharth Rao', role: 'wicketkeeper', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'mar-05', name: 'Karan Nair', role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'SLA' },
  { id: 'mar-06', name: 'Devansh Joshi', role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'RMF' },
  { id: 'mar-07', name: 'Nikhil Shetty', role: 'batter', battingStyle: 'RHB', bowlingStyle: 'OB' },
  { id: 'mar-08', name: 'Pranav Iyer', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'LB' },
  { id: 'mar-09', name: 'Arjun Salvi', role: 'bowler', battingStyle: 'LHB', bowlingStyle: 'LF' },
  { id: 'mar-10', name: 'Harshil Patel', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'RF' },
  { id: 'mar-11', name: 'Tanmay Ghosh', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'RFM' },
] as const;

const STRIKERS_PLAYERS = [
  { id: 'dec-01', name: 'Kabir Reddy', role: 'batter', battingStyle: 'LHB', bowlingStyle: null },
  { id: 'dec-02', name: 'Ishaan Verma', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'dec-03', name: 'Anirudh Shah', role: 'batter', battingStyle: 'RHB', bowlingStyle: 'OB' },
  { id: 'dec-04', name: 'Sameer Qureshi', role: 'wicketkeeper', battingStyle: 'LHB', bowlingStyle: null },
  { id: 'dec-05', name: 'Aditya Chavan', role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'RFM' },
  { id: 'dec-06', name: 'Raghav Bhat', role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'SLA' },
  { id: 'dec-07', name: 'Varun Malhotra', role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
  { id: 'dec-08', name: 'Zaid Siddiqui', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'LB' },
  { id: 'dec-09', name: 'Kunal Pawar', role: 'bowler', battingStyle: 'LHB', bowlingStyle: 'LFM' },
  { id: 'dec-10', name: 'Mayank Tiwari', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'RF' },
  { id: 'dec-11', name: 'Yashwant Gowda', role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'OB' },
] as const;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable for seed: ${name}`);
  }
  return value;
}

async function seedAccounts() {
  const adminEmail = requireEnv('ADMIN_EMAIL');
  const adminPassword = requireEnv('ADMIN_PASSWORD');
  const adminName = process.env.ADMIN_NAME?.trim() || 'Match Admin';

  const fanEmail = requireEnv('DEMO_FAN_EMAIL');
  const fanPassword = requireEnv('DEMO_FAN_PASSWORD');
  const fanName = process.env.DEMO_FAN_NAME?.trim() || 'Demo Fan';

  const store: SeedUserStore = {
    findByEmail(email) {
      return prisma.user.findUnique({ where: { email } });
    },
    create(input) {
      return prisma.user.create({ data: input });
    },
    updateByEmail(email, data) {
      return prisma.user.update({ where: { email }, data });
    },
  };

  await seedConfiguredAccounts(
    store,
    { adminEmail, adminPassword, adminName, fanEmail, fanPassword, fanName },
    (password) => bcrypt.hash(password, 12),
  );
}

async function seedCricketData() {
  for (const team of TEAMS) {
    await prisma.team.upsert({
      where: { id: team.id },
      update: {
        name: team.name,
        shortName: team.shortName,
        primaryColor: team.primaryColor,
        secondaryColor: team.secondaryColor,
        crestCode: team.crestCode,
      },
      create: { ...team },
    });
  }

  for (const player of MARINERS_PLAYERS) {
    await prisma.player.upsert({
      where: { id: player.id },
      update: {
        teamId: 'team-mar',
        name: player.name,
        role: player.role,
        battingStyle: player.battingStyle,
        bowlingStyle: player.bowlingStyle,
      },
      create: {
        ...player,
        teamId: 'team-mar',
      },
    });
  }

  for (const player of STRIKERS_PLAYERS) {
    await prisma.player.upsert({
      where: { id: player.id },
      update: {
        teamId: 'team-dec',
        name: player.name,
        role: player.role,
        battingStyle: player.battingStyle,
        bowlingStyle: player.bowlingStyle,
      },
      create: {
        ...player,
        teamId: 'team-dec',
      },
    });
  }

  // Never overwrite live match counters/seq/simulatorState when re-running seed.
  await prisma.match.upsert({
    where: { id: DEMO_MATCH_ID },
    update: {
      title: 'Coastal Mariners vs Deccan Strikers',
      venue: 'Bayview Cricket Arena',
    },
    create: {
      id: DEMO_MATCH_ID,
      title: 'Coastal Mariners vs Deccan Strikers',
      venue: 'Bayview Cricket Arena',
      oversPerInnings: 20,
      homeTeamId: 'team-mar',
      awayTeamId: 'team-dec',
      battingTeamId: 'team-mar',
      bowlingTeamId: 'team-dec',
      status: MatchStatus.live,
      currentInnings: 1,
      nextSeq: 1,
      loopCount: 0,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      startedAt: new Date(),
    },
  });

  const allEntries = [
    ...MARINERS_PLAYERS.map((p, index) => ({
      playerId: p.id,
      teamId: 'team-mar',
      battingOrder: index + 1,
    })),
    ...STRIKERS_PLAYERS.map((p, index) => ({
      playerId: p.id,
      teamId: 'team-dec',
      battingOrder: index + 1,
    })),
  ];

  for (const entry of allEntries) {
    await prisma.matchPlayer.upsert({
      where: {
        matchId_playerId: {
          matchId: DEMO_MATCH_ID,
          playerId: entry.playerId,
        },
      },
      update: {
        teamId: entry.teamId,
        playingXI: true,
        battingOrder: entry.battingOrder,
      },
      create: {
        matchId: DEMO_MATCH_ID,
        playerId: entry.playerId,
        teamId: entry.teamId,
        playingXI: true,
        battingOrder: entry.battingOrder,
      },
    });
  }
}

async function main() {
  await seedCricketData();
  await seedAccounts();
  console.log('Seed completed (teams, players, demo match, and configured accounts).');
}

main()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

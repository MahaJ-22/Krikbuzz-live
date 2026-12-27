import 'dotenv/config';
import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { disconnectPrisma, getPrismaClient } from './lib/prisma.js';
import { createAskMatchService, createCommentaryWorker } from './lib/aiMatch.js';
import { createGeminiModerationService } from './lib/aiModeration.js';
import { createPrismaChatService } from './lib/chat.js';
import { createPrismaPredictionService } from './lib/predictions.js';
import {
  createPrismaBallRepository,
  createPrismaMatchRepository,
  createPrismaUserRepository,
} from './lib/repositories.js';
import {
  createDemoSimulatorRunner,
  createPrismaSimulatorService,
} from './lib/simulator.js';
import { attachWsHub, type WsHub } from './lib/wsHub.js';

const env = loadEnv();
const prisma = getPrismaClient();
const matchRepo = createPrismaMatchRepository(prisma);
const ballRepo = createPrismaBallRepository(prisma);

let wsHub: WsHub | undefined;
const commentaryWorker = createCommentaryWorker({
  prisma,
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL,
  onCommentaryReady(update) {
    wsHub?.publishCommentaryUpdate(update);
  },
});

const simulatorService = createPrismaSimulatorService(prisma, {
  onBallCommitted(event) {
    wsHub?.publishBallCommitted(event);
    commentaryWorker.enqueue(event); // Async, strictly after WS ball broadcast.
  },
});

const moderationService = createGeminiModerationService({
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL,
  failurePolicy: env.MODERATION_FAILURE_POLICY,
});

const chatService = createPrismaChatService({
  prisma,
  moderationService,
  onChatCommitted(message) {
    wsHub?.publishChatMessage(message);
  },
});

const askService = createAskMatchService({
  prisma,
  apiKey: env.GEMINI_API_KEY,
  model: env.GEMINI_MODEL,
});

const app = createApp({
  userRepo: createPrismaUserRepository(prisma),
  matchRepo,
  ballRepo,
  simulatorService,
  predictionService: createPrismaPredictionService(prisma),
  chatService,
  askService,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  corsOrigin: env.CORS_ORIGIN,
  trustProxy: env.TRUST_PROXY_SETTING,
});

const server = http.createServer(app);
wsHub = attachWsHub({ server, matchRepo, ballRepo, path: '/ws' });

const demoSimulator = env.ENABLE_DEMO_SIMULATOR_FLAG
  ? createDemoSimulatorRunner({
      matchId: 'demo',
      intervalMs: env.DEMO_SIMULATOR_INTERVAL_MS,
      service: simulatorService,
    })
  : null;

server.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Krikbuzz Live API listening on port ${env.PORT} (${env.NODE_ENV})`);
  if (demoSimulator) {
    demoSimulator.start();
    console.log(`Demo simulator started (interval: ${env.DEMO_SIMULATOR_INTERVAL_MS}ms).`);
  }
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  if (demoSimulator) {
    await demoSimulator.stop();
  }
  await wsHub?.close();
  server.close(async () => {
    await disconnectPrisma();
    process.exit(0);
  });
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

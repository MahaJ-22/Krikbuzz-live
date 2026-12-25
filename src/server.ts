import 'dotenv/config';
import http from 'node:http';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { disconnectPrisma, getPrismaClient } from './lib/prisma.js';
import { createPrismaMatchRepository, createPrismaUserRepository } from './lib/repositories.js';

const env = loadEnv();
const prisma = getPrismaClient();

const app = createApp({
  userRepo: createPrismaUserRepository(prisma),
  matchRepo: createPrismaMatchRepository(prisma),
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  corsOrigin: env.CORS_ORIGIN,
  trustProxy: env.TRUST_PROXY_SETTING,
});

const server = http.createServer(app);

server.listen(env.PORT, () => {
  console.log(`Krikbuzz Live API listening on port ${env.PORT} (${env.NODE_ENV})`);
});

async function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down gracefully...`);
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

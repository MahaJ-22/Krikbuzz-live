import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';
import helmet from 'helmet';
import type { TrustProxySetting } from './config/env.js';
import type { AskMatchService } from './lib/aiMatch.js';
import type { ChatService } from './lib/chat.js';
import type { PredictionService } from './lib/predictions.js';
import type { BallRepository, MatchRepository, UserRepository } from './lib/repositories.js';
import type { MatchSimulatorService } from './lib/simulator.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createAuthRouter, type AuthRateLimitConfig } from './routes/auth.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter, type ChatRateLimitConfig } from './routes/matches.js';

export interface AppDependencies {
  userRepo: UserRepository;
  matchRepo: MatchRepository;
  ballRepo?: BallRepository;
  simulatorService?: MatchSimulatorService;
  predictionService?: PredictionService;
  chatService?: ChatService;
  askService?: AskMatchService;
  chatRateLimit?: ChatRateLimitConfig;
  jwtSecret: string;
  jwtExpiresIn: string;
  corsOrigin: string;
  trustProxy?: TrustProxySetting;
  authRateLimit?: AuthRateLimitConfig;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.disable('x-powered-by');
  if (deps.trustProxy !== undefined) {
    app.set('trust proxy', deps.trustProxy);
  }
  app.use(helmet());
  app.use(
    cors({
      origin: deps.corsOrigin.split(',').map((item) => item.trim()).filter(Boolean),
      credentials: false,
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  const { requireAuth, requireRole } = createAuthMiddleware({
    userRepo: deps.userRepo,
    jwtSecret: deps.jwtSecret,
  });

  app.use('/api/health', createHealthRouter());
  app.use(
    '/api/auth',
    createAuthRouter({
      userRepo: deps.userRepo,
      jwtSecret: deps.jwtSecret,
      jwtExpiresIn: deps.jwtExpiresIn,
      rateLimit: deps.authRateLimit,
    }),
  );
  app.use(
    '/api/matches',
    createMatchesRouter({
      matchRepo: deps.matchRepo,
      ballRepo: deps.ballRepo,
      simulatorService: deps.simulatorService,
      predictionService: deps.predictionService,
      chatService: deps.chatService,
      askService: deps.askService,
      chatRateLimit: deps.chatRateLimit,
      requireAuth,
      requireAdmin: requireRole('admin'),
    }),
  );

  // Serve the built React app (web/dist) from the same service.
  const webDist = fileURLToPath(new URL('../web/dist', import.meta.url));
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.use((req, res, next) => {
      const isReserved = /^\/(api|ws|assets)(\/|$)/i.test(req.path);
      if (req.method !== 'GET' || isReserved || !req.accepts('html')) {
        next();
        return;
      }
      res.sendFile('index.html', { root: webDist });
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (
      typeof err === 'object' &&
      err !== null &&
      'type' in err &&
      (err as { type?: unknown }).type === 'entity.parse.failed'
    ) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    console.error('Unhandled API error:', err instanceof Error ? err.message : 'Unknown error');
    res.status(500).json({ error: 'Internal server error.' });
  };
  app.use(errorHandler);

  return app;
}

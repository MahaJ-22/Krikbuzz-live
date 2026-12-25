import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  hashPassword,
  signAccessToken,
  toPublicUser,
  verifyPassword,
} from '../lib/auth.js';
import { DuplicateEmailError, type UserRepository } from '../lib/repositories.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Must be a valid email address.')),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters long.')
    .max(128, 'Password must be at most 128 characters long.'),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required.')
    .max(80, 'Name must be at most 80 characters long.'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Must be a valid email address.')),
  password: z.string().min(1, 'Password is required.').max(128),
});

export interface AuthRateLimitConfig {
  signupMax?: number;
  loginMax?: number;
  windowMs?: number;
  now?: () => number;
}

const DEFAULT_AUTH_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_SIGNUP_MAX = 10;
const DEFAULT_LOGIN_MAX = 10;

export function createAuthRouter(deps: {
  userRepo: UserRepository;
  jwtSecret: string;
  jwtExpiresIn: string;
  rateLimit?: AuthRateLimitConfig;
}): Router {
  const router = Router();
  const windowMs = deps.rateLimit?.windowMs ?? DEFAULT_AUTH_WINDOW_MS;

  const signupLimiter: RequestHandler = createRateLimiter({
    keyPrefix: 'auth-signup',
    windowMs,
    max: deps.rateLimit?.signupMax ?? DEFAULT_SIGNUP_MAX,
    now: deps.rateLimit?.now,
    message: 'Too many signup attempts. Please try again later.',
  });

  const loginLimiter: RequestHandler = createRateLimiter({
    keyPrefix: 'auth-login',
    windowMs,
    max: deps.rateLimit?.loginMax ?? DEFAULT_LOGIN_MAX,
    now: deps.rateLimit?.now,
    message: 'Too many login attempts. Please try again later.',
  });

  router.post('/signup', signupLimiter, async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    const { email, password, name } = parsed.data;
    const existing = await deps.userRepo.findByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = await hashPassword(password);

    // Server always assigns 'fan'; any role field submitted by the client is stripped and ignored.
    try {
      const user = await deps.userRepo.create({
        email,
        passwordHash,
        name,
        role: 'fan',
      });
      const token = signAccessToken(user, deps.jwtSecret, deps.jwtExpiresIn);
      res.status(201).json({ token, user: toPublicUser(user) });
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        res.status(409).json({ error: error.message });
        return;
      }
      throw error;
    }
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed.',
        details: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    const { email, password } = parsed.data;
    const user = await deps.userRepo.findByEmail(email);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = signAccessToken(user, deps.jwtSecret, deps.jwtExpiresIn);
    res.status(200).json({ token, user: toPublicUser(user) });
  });

  return router;
}

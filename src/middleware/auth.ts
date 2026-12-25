import type { Request, RequestHandler } from 'express';
import { verifyAccessToken, type UserRole } from '../lib/auth.js';
import type { UserRepository } from '../lib/repositories.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

function extractBearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

export function createAuthMiddleware(deps: { userRepo: UserRepository; jwtSecret: string }) {
  const requireAuth: RequestHandler = async (req, res, next) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const payload = verifyAccessToken(token, deps.jwtSecret);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired token.' });
      return;
    }

    const user = await deps.userRepo.findById(payload.sub);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired token.' });
      return;
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    next();
  };

  function requireRole(role: UserRole): RequestHandler {
    return (req, res, next) => {
      if (!req.user) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      if (req.user.role !== role) {
        res.status(403).json({ error: 'Forbidden: insufficient permissions.' });
        return;
      }
      next();
    };
  }

  return { requireAuth, requireRole };
}

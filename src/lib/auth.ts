import bcrypt from 'bcryptjs';
import jwt, { type SignOptions } from 'jsonwebtoken';

export type UserRole = 'fan' | 'admin';

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: Date;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
}

const BCRYPT_ROUNDS = 12;

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function signAccessToken(
  user: Pick<UserRecord, 'id' | 'role'>,
  jwtSecret: string,
  expiresIn: string,
): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.role,
  };
  return jwt.sign(payload, jwtSecret, {
    algorithm: 'HS256',
    expiresIn: expiresIn as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string, jwtSecret: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      (decoded.role !== 'fan' && decoded.role !== 'admin')
    ) {
      return null;
    }
    return {
      sub: decoded.sub,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

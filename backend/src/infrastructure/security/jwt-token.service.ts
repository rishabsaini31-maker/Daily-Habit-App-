import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { ITokenService, TokenPayload } from '../../usecases/ports/token.service.port.js';

// Ephemeral per-process fallback only for local dev/test when JWT_SECRET is unset
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

export class JwtTokenService implements ITokenService {
  private readonly secret: string;

  constructor(secret?: string) {
    const resolvedSecret = secret || process.env.JWT_SECRET;
    if (!resolvedSecret) {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('CRITICAL SECURITY ERROR: JWT_SECRET environment variable must be set in production.');
      }
      this.secret = EPHEMERAL_DEV_SECRET;
    } else {
      if (process.env.NODE_ENV === 'production' && resolvedSecret.length < 32) {
        throw new Error('CRITICAL SECURITY ERROR: JWT_SECRET must be at least 32 characters in production.');
      }
      this.secret = resolvedSecret;
    }
  }

  public signToken(payload: TokenPayload, expiresInSeconds: number = 3600): string {
    return jwt.sign(
      {
        sub: payload.sub,
        email: payload.email,
        role: payload.role,
        timezone: payload.timezone,
      },
      this.secret,
      { algorithm: 'HS256', expiresIn: expiresInSeconds }
    );
  }

  public verifyToken(token: string): TokenPayload | null {
    try {
      const decoded = jwt.verify(token, this.secret, { algorithms: ['HS256'] }) as any;
      if (!decoded || !decoded.sub) {
        return null;
      }
      return {
        sub: decoded.sub,
        email: decoded.email,
        role: decoded.role,
        timezone: decoded.timezone,
      };
    } catch {
      return null;
    }
  }
}

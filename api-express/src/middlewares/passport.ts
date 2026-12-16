import passport from 'passport';
import { Strategy as JwtStrategy, ExtractJwt, StrategyOptions } from 'passport-jwt';
import { HeaderAPIKeyStrategy } from 'passport-headerapikey';
import prisma from '~/prisma';
import { recordAppVersion } from '~/utils/record-app-version';
import { ApiKey, User } from '@prisma/client';
import type { Request } from 'express';
import { SECRET, PROCONNECT_ADMIN_DISABLED } from '~/config';
import { SESSION_COOKIE_NAME } from '~/utils/cookie';
import {
  hasValidProConnect,
  isTokenRevokedByPasswordChange,
  type SessionTokenPayload,
} from '~/utils/session-token';

type JwtPayload = SessionTokenPayload & { iat?: number };

// Code renvoyé (403) quand un admin a une session valide mais pas d'authentification ProConnect récente
export const PROCONNECT_REQUIRED = 'PROCONNECT_REQUIRED';

const cookieExtractor = (req: Request): string | null => {
  // console.log('Cookies extractor called', req.cookies);
  const token = req && req.cookies ? req.cookies[SESSION_COOKIE_NAME] : null;
  // console.log('Extracted token:', token);
  // console.log('Secret key', SECRET);
  return token;
};

// Native WebView clients can't rely on cross-site cookies (WebKit ITP),
// so they send the JWT as `Authorization: Bearer <token>` instead.
// Only applied to the user/admin strategies — the apiKey strategy reads
// its own key from the same header but is mounted on /v1/ routes only.
const bearerExtractor = (req: Request): string | null => {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    return auth.substring('Bearer '.length);
  }
  return null;
};

const jwtOptions: StrategyOptions = {
  jwtFromRequest: ExtractJwt.fromExtractors([cookieExtractor, bearerExtractor]),
  secretOrKey: SECRET,
};

passport.use(
  'user',
  new JwtStrategy(
    { ...jwtOptions, passReqToCallback: true },
    async (req: Request, jwt_payload: JwtPayload, done: (error: Error | null, user: User | null) => void) => {
      // console.log('JWT Strategy called');
      // console.log('JWT payload:', jwt_payload);

      try {
        if (!jwt_payload || typeof jwt_payload !== 'object') {
          // console.log('Invalid JWT payload');
          return done(null, null);
        }

        if (!jwt_payload.userId) {
          // console.log('No userId in JWT payload');
          return done(null, null);
        }

        // console.log('Attempting to find user with ID:', jwt_payload.userId);
        const user = await prisma.user.findUnique({
          where: { id: jwt_payload.userId },
          include: { Password: { select: { password_changed_at: true } } },
        });

        if (user) {
          // console.log('User found:', user.email);
          // console.log('User found:', user.id);
          if (user.deleted_at) {
            // console.log('User has been deleted');
            return done(null, null);
          }
          const { Password, ...userWithoutPassword } = user;
          if (isTokenRevokedByPasswordChange(jwt_payload, Password?.password_changed_at)) {
            return done(null, null);
          }
          // console.log('Authentication successful');
          recordAppVersion(user, req.headers);
          return done(null, userWithoutPassword);
        } else {
          // console.log('User not found in database');
          return done(null, null);
        }
      } catch (error) {
        // console.error('Error in Passport strategy:', error);
        return done(error as Error, null);
      }
    }
  )
);

passport.use(
  'admin',
  new JwtStrategy(
    jwtOptions,
    async (
      jwt_payload: JwtPayload,
      done: (error: Error | null, user: User | null | false, info?: { code: string }) => void
    ) => {
      // console.log('JWT Strategy called');
      // console.log('JWT payload:', jwt_payload);

      try {
        if (!jwt_payload || typeof jwt_payload !== 'object') {
          // console.log('Invalid JWT payload');
          return done(null, null);
        }

        if (!jwt_payload.userId) {
          // console.log('No userId in JWT payload');
          return done(null, null);
        }

        const user = await prisma.user.findUnique({
          where: { id: jwt_payload.userId, isZacharieAdmin: true, deleted_at: null },
          include: { Password: { select: { password_changed_at: true } } },
        });

        if (!user) {
          return done(null, null);
        }

        const { Password, ...userWithoutPassword } = user;
        if (isTokenRevokedByPasswordChange(jwt_payload, Password?.password_changed_at)) {
          return done(null, null);
        }

        if (!PROCONNECT_ADMIN_DISABLED && !hasValidProConnect(jwt_payload)) {
          return done(null, false, { code: PROCONNECT_REQUIRED });
        }

        return done(null, userWithoutPassword);
      } catch (error) {
        // console.error('Error in Passport strategy:', error);
        return done(error as Error, null);
      }
    }
  )
);

passport.use(
  'apiKey',
  new HeaderAPIKeyStrategy(
    { header: 'Authorization', prefix: 'Bearer ' },
    true,
    async (
      apiKey: string,
      done: (error: Error | null, apiKey?: ApiKey, info?: any) => void,
      req: Request
    ) => {
      try {
        const key = await prisma.apiKey.findFirst({
          where: {
            private_key: apiKey,
            active: true,
            deleted_at: null,
            OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }],
          },
        });

        if (!key) {
          return done(null, undefined);
        }

        await prisma.apiKey.update({
          where: { id: key.id },
          data: { last_used_at: new Date() },
        });

        await prisma.apiKeyLog.create({
          data: {
            api_key_id: key.id,
            action: 'USED',
            ip_address: req.ip,
            user_agent: req.headers['user-agent'],
            endpoint: req.originalUrl,
          },
        });

        return done(null, key);
      } catch (error) {
        console.error('Error in Passport strategy:', error);
        return done(error as Error);
      }
    }
  )
);

import jwt, { JwtPayload, SignOptions } from 'jsonwebtoken';
import env from '../config/env';
import { unauthorized } from './errors';

export interface AccessTokenPayload extends JwtPayload {
  sub: string;
  role: string;
  typ: 'access';
}

export interface RefreshTokenPayload extends JwtPayload {
  sub: string;
  typ: 'refresh';
  jti: string;
}

export const signAccessToken = (user: { id: string; role: string }): string => {
  const options: SignOptions = { expiresIn: env.JWT_ACCESS_TTL_SECONDS };
  return jwt.sign({ sub: user.id, role: user.role, typ: 'access' }, env.JWT_ACCESS_SECRET, options);
};

export const signRefreshToken = (user: { id: string; role: string }, jti: string): string => {
  const options: SignOptions = { expiresIn: env.JWT_REFRESH_TTL_DAYS * 86_400, jwtid: jti };
  return jwt.sign({ sub: user.id, role: user.role, typ: 'refresh' }, env.JWT_REFRESH_SECRET, options);
};

export const verifyAccessToken = (token: string): AccessTokenPayload => {
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessTokenPayload;
    if (payload.typ !== 'access' || !payload.sub) throw new Error('invalid token type');
    return payload;
  } catch {
    throw unauthorized('Invalid or expired access token');
  }
};

export const verifyRefreshToken = (token: string): RefreshTokenPayload => {
  try {
    const payload = jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
    if (payload.typ !== 'refresh' || !payload.sub || !payload.jti) throw new Error('invalid token');
    return payload;
  } catch {
    throw unauthorized('Invalid or expired refresh token');
  }
};

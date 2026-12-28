import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { IUserDocument } from '../../models/User';

const DEFAULT_ACCESS_EXPIRE = '15m';
const DEFAULT_REFRESH_DAYS = 30;

export const hashRefreshToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');

export const generateAccessToken = (userId: string): string =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET!, {
    expiresIn: (process.env.JWT_EXPIRE || DEFAULT_ACCESS_EXPIRE) as any,
  });

const getRefreshDays = (): number => {
  const raw = Number(process.env.JWT_REFRESH_EXPIRE_DAYS);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 365) return Math.floor(raw);
  return DEFAULT_REFRESH_DAYS;
};

export interface TokenPair {
  token: string;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

/**
 * Creates a short-lived access token and a random refresh token. Only the
 * SHA-256 hash of the refresh token is stored on the user document.
 */
export const issueTokenPair = async (user: IUserDocument): Promise<TokenPair> => {
  const refreshToken = crypto.randomBytes(48).toString('hex');
  const refreshTokenExpiresAt = new Date(
    Date.now() + getRefreshDays() * 24 * 60 * 60 * 1000
  );

  user.refreshTokenHash = hashRefreshToken(refreshToken);
  user.refreshTokenExpire = refreshTokenExpiresAt;
  await user.save({ validateBeforeSave: false });

  return {
    token: generateAccessToken(user._id.toString()),
    refreshToken,
    refreshTokenExpiresAt,
  };
};

export const clearRefreshToken = async (user: IUserDocument): Promise<void> => {
  user.refreshTokenHash = undefined;
  user.refreshTokenExpire = undefined;
  await user.save({ validateBeforeSave: false });
};

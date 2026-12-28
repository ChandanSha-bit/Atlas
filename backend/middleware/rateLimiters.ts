import rateLimit from 'express-rate-limit';

const numericEnv = (name: string, fallback: number): number => {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const limiterDefaults = {
  standardHeaders: true,
  legacyHeaders: false,
};

export const apiLimiter = rateLimit({
  ...limiterDefaults,
  windowMs: 15 * 60 * 1000,
  max: numericEnv('RATE_LIMIT_MAX', 300),
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.',
  },
  skip: (req) => req.method === 'OPTIONS',
});

export const authLimiter = rateLimit({
  ...limiterDefaults,
  windowMs: 15 * 60 * 1000,
  max: numericEnv('AUTH_RATE_LIMIT_MAX', 10),
  skipSuccessfulRequests: true,
  message: {
    success: false,
    message: 'Too many attempts from this IP. Please try again after 15 minutes.',
  },
});

export const refreshLimiter = rateLimit({
  ...limiterDefaults,
  windowMs: 15 * 60 * 1000,
  max: numericEnv('REFRESH_RATE_LIMIT_MAX', 60),
  message: {
    success: false,
    message: 'Too many token refresh attempts. Please try again later.',
  },
});

export const aiLimiter = rateLimit({
  ...limiterDefaults,
  windowMs: 60 * 1000,
  max: numericEnv('AI_RATE_LIMIT_MAX', 30),
  message: {
    success: false,
    message: 'Too many AI requests. Please slow down and try again shortly.',
  },
});

export const uploadLimiter = rateLimit({
  ...limiterDefaults,
  windowMs: 15 * 60 * 1000,
  max: numericEnv('UPLOAD_RATE_LIMIT_MAX', 20),
  message: {
    success: false,
    message: 'Too many uploads. Please try again later.',
  },
});

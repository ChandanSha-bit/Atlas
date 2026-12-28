import { describe, it, expect, mock, beforeEach, afterEach } from 'bun:test';
import jwt from 'jsonwebtoken';

process.env.DISABLE_QUEUES = 'true';
process.env.JWT_SECRET = 'test-jwt-secret-that-is-long-enough-for-tests';

const mockFindById = mock((_id: string) => ({
  select: async () => null,
}));

mock.module('../models/User', () => ({
  default: {
    findById: mockFindById,
  },
}));

const { sanitizeValue, default: sanitizeRequest } = await import('../middleware/sanitize');
const { default: requestIdMiddleware } = await import('../middleware/requestId');
const {
  getMetrics,
  recordHttpRequest,
  recordJob,
  incrementInFlight,
  decrementInFlight,
  resetMetrics,
} = await import('../utils/metrics');
const {
  hashRefreshToken,
  generateAccessToken,
  issueTokenPair,
  clearRefreshToken,
} = await import('../services/auth/tokens');
const { protect } = await import('../middleware/authMiddleware');
const { isQueueEnabled, getRedisConnectionOptions, queueImageGenerate } = await import(
  '../services/jobs'
);

describe('input sanitization', () => {
  it('strips mongo operators, prototype-pollution keys and null bytes', () => {
    const dirty = {
      $where: '1 === 1',
      'user.name': 'admin',
      __proto__: { polluted: true },
      constructor: { prototype: { polluted: true } },
      prototype: 'bad',
      message: 'hello\u0000 world',
      nested: { $gt: '', keep: 'ok', list: [{ $set: 1, value: 'a\u0000b' }] },
    };

    const cleaned = sanitizeValue(dirty, 0) as Record<string, any>;

    expect(cleaned.$where).toBeUndefined();
    expect(cleaned['user.name']).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(cleaned, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(cleaned, 'prototype')).toBe(false);
    expect(cleaned.message).toBe('hello world');
    expect(cleaned.nested.$gt).toBeUndefined();
    expect(cleaned.nested.keep).toBe('ok');
    expect(cleaned.nested.list[0].$set).toBeUndefined();
    expect(cleaned.nested.list[0].value).toBe('ab');
    expect(({} as any).polluted).toBeUndefined();
  });

  it('sanitizes req.body and req.params through middleware', () => {
    const req: any = {
      body: { email: { $ne: null }, text: 'a\u0000b' },
      params: { id: 'field\u0000name' },
    };
    let called = false;
    sanitizeRequest(req, {} as any, () => {
      called = true;
    });

    expect(called).toBe(true);
    expect(req.body).toEqual({ email: {}, text: 'ab' });
    expect(req.params).toEqual({ id: 'fieldname' });
  });
});

describe('request IDs', () => {
  it('keeps a safe incoming X-Request-Id', () => {
    const headers: Record<string, string> = {};
    const req: any = { headers: { 'x-request-id': 'client-id-12345' }, requestId: undefined };
    const res: any = { setHeader: (name: string, value: string) => { headers[name] = value; } };
    let called = false;
    requestIdMiddleware(req, res, () => { called = true; });

    expect(called).toBe(true);
    expect(req.requestId).toBe('client-id-12345');
    expect(headers['X-Request-Id']).toBe('client-id-12345');
  });

  it('ignores unsafe incoming IDs and generates a UUID', () => {
    const headers: Record<string, string> = {};
    const req: any = { headers: { 'x-request-id': '<script>alert(1)</script>' }, requestId: undefined };
    const res: any = { setHeader: (name: string, value: string) => { headers[name] = value; } };
    requestIdMiddleware(req, res, () => {});

    expect(req.requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(headers['X-Request-Id']).toBe(req.requestId);
  });
});

describe('metrics', () => {
  beforeEach(() => resetMetrics());

  it('tracks requests, status codes, latency buckets, in-flight count and jobs', () => {
    incrementInFlight();
    recordHttpRequest({ method: 'GET', path: '/api/chat', statusCode: 200, durationMs: 42 });
    recordHttpRequest({ method: 'POST', path: '/api/chat', statusCode: 500, durationMs: 7000 });
    decrementInFlight();
    recordJob('email', 'queued');
    recordJob('email', 'completed');
    recordJob('email', 'failed');

    const metrics = getMetrics();
    expect(metrics.requests.total).toBe(2);
    expect(metrics.requests.inFlight).toBe(0);
    expect(metrics.requests.errors).toBe(1);
    expect(metrics.requests.byMethod).toEqual({ GET: 1, POST: 1 });
    expect(metrics.requests.byStatus).toEqual({ '200': 1, '500': 1 });
    expect(metrics.latency.bucketsMs['50']).toBe(1);
    expect(metrics.latency.overflow).toBe(1);
    expect(metrics.jobs.email).toEqual({ queued: 1, completed: 1, failed: 1 });
  });
});

describe('auth token helpers', () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalRefreshDays = process.env.JWT_REFRESH_EXPIRE_DAYS;
  const originalAccessExpire = process.env.JWT_EXPIRE;

  afterEach(() => {
    process.env.JWT_SECRET = originalSecret;
    if (originalRefreshDays === undefined) delete process.env.JWT_REFRESH_EXPIRE_DAYS;
    else process.env.JWT_REFRESH_EXPIRE_DAYS = originalRefreshDays;
    if (originalAccessExpire === undefined) delete process.env.JWT_EXPIRE;
    else process.env.JWT_EXPIRE = originalAccessExpire;
  });

  it('hashes refresh tokens deterministically', () => {
    expect(hashRefreshToken('abc')).toBe(hashRefreshToken('abc'));
    expect(hashRefreshToken('abc')).toHaveLength(64);
    expect(hashRefreshToken('abc')).not.toBe(hashRefreshToken('abd'));
  });

  it('issues a short-lived access token and stores only the refresh token hash', async () => {
    const save = mock(async () => {});
    const user: any = { _id: { toString: () => '507f1f77bcf86cd799439011' }, save };

    const pair = await issueTokenPair(user);

    expect(pair.refreshToken).toMatch(/^[0-9a-f]{96}$/);
    expect(user.refreshTokenHash).toBe(hashRefreshToken(pair.refreshToken));
    expect(user.refreshTokenHash).not.toBe(pair.refreshToken);
    expect(user.refreshTokenExpire.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000);
    expect(save).toHaveBeenCalledTimes(1);

    const decoded = jwt.decode(pair.token) as { id: string; iat: number; exp: number };
    expect(decoded.id).toBe('507f1f77bcf86cd799439011');
    expect(decoded.exp - decoded.iat).toBe(15 * 60);
  });

  it('clears stored refresh tokens on logout', async () => {
    const save = mock(async () => {});
    const user: any = {
      refreshTokenHash: 'hash',
      refreshTokenExpire: new Date(),
      save,
    };

    await clearRefreshToken(user);

    expect(user.refreshTokenHash).toBeUndefined();
    expect(user.refreshTokenExpire).toBeUndefined();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('rejects requests for users that were deleted after token issuance', async () => {
    process.env.JWT_SECRET = 'test-jwt-secret-that-is-long-enough-for-tests';
    const token = generateAccessToken('507f1f77bcf86cd799439011');
    const req: any = { headers: { authorization: `Bearer ${token}` }, requestId: 'req-1' };
    let statusCode = 0;
    let body: any = null;
    let nextCalled = false;
    const res: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        body = payload;
        return this;
      },
    };

    await protect(req, res, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(statusCode).toBe(401);
    expect(body.message).toContain('no longer exists');
  });

  it('rejects missing authorization headers with 401', async () => {
    const req: any = { headers: {}, requestId: 'req-2' };
    let statusCode = 0;
    let nextCalled = false;
    const res: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    };

    await protect(req, res, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(statusCode).toBe(401);
  });
});

describe('background job queues', () => {
  const originalRedisUrl = process.env.REDIS_URL;
  const originalDisable = process.env.DISABLE_QUEUES;

  afterEach(() => {
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
    if (originalDisable === undefined) delete process.env.DISABLE_QUEUES;
    else process.env.DISABLE_QUEUES = originalDisable;
  });

  it('is disabled when REDIS_URL is missing or DISABLE_QUEUES=true', async () => {
    delete process.env.REDIS_URL;
    delete process.env.DISABLE_QUEUES;
    expect(isQueueEnabled()).toBe(false);

    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.DISABLE_QUEUES = 'true';
    expect(isQueueEnabled()).toBe(false);
    expect(await queueImageGenerate({ userId: 'u1', prompt: 'cat', size: '1024x1024', quality: 'standard' })).toBeNull();
  });

  it('parses Redis connection options from REDIS_URL', () => {
    process.env.REDIS_URL = 'rediss://user:pass@redis.example.com:6380/2';
    const options = getRedisConnectionOptions() as any;

    expect(options.host).toBe('redis.example.com');
    expect(options.port).toBe(6380);
    expect(options.username).toBe('user');
    expect(options.password).toBe('pass');
    expect(options.db).toBe(2);
    expect(options.tls).toEqual({});
    expect(options.maxRetriesPerRequest).toBeNull();
  });
});

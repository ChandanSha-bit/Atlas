import express, { Request, Response } from 'express';
import mongoose from 'mongoose';
import redis from '../config/redis';
import { getMetrics } from '../utils/metrics';

const router = express.Router();

const checkDatabase = (): { ok: boolean; state: string } => {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  const readyState = mongoose.connection?.readyState ?? 0;
  return {
    ok: readyState === 1,
    state: states[readyState] || 'unknown',
  };
};

const checkRedis = async (): Promise<{ ok: boolean; configured: boolean; state: string }> => {
  if (!redis) return { ok: true, configured: false, state: 'disabled' };
  try {
    const pong = await redis.ping();
    return { ok: pong === 'PONG', configured: true, state: 'connected' };
  } catch {
    return { ok: false, configured: true, state: 'unreachable' };
  }
};

router.get('/health', (_req: Request, res: Response) => {
  res.status(200).json({
    status: 'ok',
    service: 'atlas-backend',
    version: process.env.npm_package_version || '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

router.get('/ready', async (_req: Request, res: Response) => {
  const database = checkDatabase();
  const cache = await checkRedis();
  const ready = database.ok && cache.ok;

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    checks: { database, redis: cache },
    timestamp: new Date().toISOString(),
  });
});

router.get('/metrics', (req: Request, res: Response) => {
  const expectedToken = process.env.METRICS_TOKEN;
  if (expectedToken) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (token !== expectedToken) {
      return res.status(401).json({ success: false, message: 'Not authorized.' });
    }
  }
  res.status(200).json(getMetrics());
});

export default router;

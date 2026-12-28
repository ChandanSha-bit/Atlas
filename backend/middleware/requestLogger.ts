import { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';
import { decrementInFlight, incrementInFlight, recordHttpRequest } from '../utils/metrics';

const shouldSkip = (path: string): boolean =>
  path === '/health' || path === '/ready' || path === '/favicon.ico';

/**
 * Logs one structured line per request with status and latency, and feeds
 * the in-memory metrics registry used by /metrics.
 */
const requestLogger = (req: Request, res: Response, next: NextFunction) => {
  const startedAt = process.hrtime.bigint();
  incrementInFlight();

  res.on('finish', () => {
    decrementInFlight();
    const durationMs =
      Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const path = req.originalUrl?.split('?')[0] || req.path || '/';
    const statusCode = res.statusCode;
    const roundedDuration = Number(durationMs.toFixed(2));

    recordHttpRequest({
      method: req.method,
      path,
      statusCode,
      durationMs: roundedDuration,
    });

    if (shouldSkip(path)) return;

    const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
    logger.log(level, `${req.method} ${path} ${statusCode} ${roundedDuration}ms`, {
      requestId: req.requestId,
      method: req.method,
      path,
      statusCode,
      durationMs: roundedDuration,
      userId: req.user?._id?.toString?.(),
    });
  });

  next();
};

export default requestLogger;

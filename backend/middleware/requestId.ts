import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

const INCOMING_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const requestId = (req: Request, res: Response, next: NextFunction) => {
  const incoming = req.headers['x-request-id'];
  const safeIncoming =
    typeof incoming === 'string' && INCOMING_ID_PATTERN.test(incoming)
      ? incoming
      : '';
  req.requestId = safeIncoming || crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
};

export default requestId;

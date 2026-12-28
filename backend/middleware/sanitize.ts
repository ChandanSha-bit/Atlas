import { Request, Response, NextFunction } from 'express';

const isDangerousKey = (key: string): boolean =>
  key.startsWith('$') ||
  key.includes('.') ||
  key === '__proto__' ||
  key === 'constructor' ||
  key === 'prototype';

const sanitizeString = (value: string): string =>
  value.includes('\u0000') ? value.replace(/\u0000/g, '') : value;

const sanitizeValue = (value: unknown, depth: number): unknown => {
  if (depth > 20) return undefined;
  if (typeof value === 'string') return sanitizeString(value);
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (isDangerousKey(key)) continue;
      const cleaned = sanitizeValue(child, depth + 1);
      if (cleaned !== undefined) output[key] = cleaned;
    }
    return output;
  }
  return value;
};

/**
 * Removes Mongo operator keys (keys starting with "$" or containing "."),
 * prototype-pollution keys, and null bytes from request bodies and params.
 */
const sanitizeRequest = (req: Request, _res: Response, next: NextFunction) => {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body, 0);
  }
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeValue(req.params, 0) as typeof req.params;
  }
  next();
};

export { sanitizeString, sanitizeValue };
export default sanitizeRequest;

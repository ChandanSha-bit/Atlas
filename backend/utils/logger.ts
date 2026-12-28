import winston from 'winston';

const useJsonLogs =
  process.env.LOG_FORMAT === 'json' ||
  process.env.NODE_ENV === 'production';

const devFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.printf((info) => {
    const {
      timestamp,
      level,
      message,
      requestId,
      stack,
      service,
      ...meta
    } = info as Record<string, unknown>;
    const rid = requestId ? ` [${requestId}]` : '';
    const extraKeys = Object.keys(meta).filter(
      (key) => key !== 'splat' && key !== Symbol.for('level').toString()
    );
    const extra =
      extraKeys.length > 0
        ? ` ${JSON.stringify(
            Object.fromEntries(extraKeys.map((key) => [key, meta[key]]))
          )}`
        : '';
    return `${timestamp} ${String(level).toUpperCase()}${rid}: ${message}${
      stack ? `\n${stack}` : ''
    }${extra}`;
  })
);

const jsonFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.json()
);

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  defaultMeta: { service: 'atlas-backend' },
  format: useJsonLogs ? jsonFormat : devFormat,
  transports: [new winston.transports.Console()],
});

export const logWithRequest = (
  level: 'info' | 'warn' | 'error',
  message: string,
  requestId?: string,
  meta: Record<string, unknown> = {}
) => {
  logger[level](message, { ...(requestId ? { requestId } : {}), ...meta });
};

export default logger;

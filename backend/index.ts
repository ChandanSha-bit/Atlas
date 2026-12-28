import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import mongoose from 'mongoose';

import connectDB from './config/db';
import passport from './config/passport';
import logger from './utils/logger';
import requestId from './middleware/requestId';
import requestLogger from './middleware/requestLogger';
import sanitizeRequest from './middleware/sanitize';
import { apiLimiter } from './middleware/rateLimiters';
import { startJobWorkers, stopJobWorkers } from './services/jobs';

connectDB();
startJobWorkers();

const app = express();

app.set('trust proxy', 1);
app.use(passport.initialize());
app.use(helmet());
app.use(requestId);
app.use(requestLogger);

const allowedOrigins = [
  'http://localhost:3000',
  'https://Atlas-swart-eight.vercel.app',
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
];

app.use(
  cors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    credentials: true,
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(sanitizeRequest);

import systemRoutes from './routes/systemRoutes';
import authRoutes from './routes/authRoutes';
import oauthRoutes from './routes/oauthRoutes';
import chatRoutes from './routes/chatRoutes';
import userRoutes from './routes/userRoutes';
import paymentRoutes from './routes/paymentRoutes';
import imageRoutes from './routes/imageRoutes';
import documentRoutes from './routes/documentRoutes';

// Health, readiness, and metrics endpoints stay outside the global API limiter.
app.use('/', systemRoutes);

app.use('/api', apiLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/auth', oauthRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/user', userRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/images', imageRoutes);
app.use('/api/documents', documentRoutes);

import swaggerUi from 'swagger-ui-express';
import swaggerSpec from './config/swagger';
app.use(
  '/api/docs',
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customCss: '.swagger-ui .topbar { display: none }',
    customSiteTitle: 'Atlas API Docs',
  })
);

app.get('/', (_req, res) => {
  res.send('Atlas API is protected and running smoothly...');
});

import errorHandler from './middleware/errorHandler';
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  logger.info(`Atlas server running on port ${PORT}`);
});

const gracefulShutdown = async (signal: string) => {
  logger.info(`${signal} received. Shutting down gracefully...`);
  server.close(async () => {
    logger.info('HTTP server closed');
    await stopJobWorkers().catch(() => {});
    await mongoose.connection.close();
    logger.info('MongoDB connection closed');
    process.exit(0);
  });
  setTimeout(() => {
    logger.error('Forced shutdown after 10s timeout');
    process.exit(1);
  }, 10000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

import { Queue, Worker, type ConnectionOptions, type JobsOptions } from 'bullmq';
import logger from '../../utils/logger';
import { recordJob } from '../../utils/metrics';
import { sendEmailDirect, type SendEmailOptions } from '../../utils/sendEmail';
import {
  runQueuedJob,
  processDocumentIngestJob,
  processEmailJob,
  processImageGenerateJob,
} from './processors';
import type {
  DocumentIngestJobData,
  EmailJobData,
  ImageGenerateJobData,
  JobName,
} from './types';

export * from './types';

const queues = new Map<JobName, Queue>();
const workers: Worker[] = [];

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 24 * 60 * 60, count: 200 },
  removeOnFail: { age: 7 * 24 * 60 * 60, count: 500 },
};

export const isQueueEnabled = (): boolean =>
  Boolean(process.env.REDIS_URL) && process.env.DISABLE_QUEUES !== 'true';

export const getRedisConnectionOptions = (): ConnectionOptions => {
  const url = new URL(process.env.REDIS_URL || 'redis://localhost:6379');
  const dbFromPath = url.pathname.replace('/', '');
  return {
    host: url.hostname,
    port: Number(url.port) || 6379,
    username: url.username || undefined,
    password: url.password || undefined,
    db: dbFromPath ? Number(dbFromPath) || 0 : 0,
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
};

export const getQueue = (name: JobName): Queue => {
  const existing = queues.get(name);
  if (existing) return existing;
  const queue = new Queue(name, {
    connection: getRedisConnectionOptions(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  queue.on('error', (error) => {
    logger.error(`Queue ${name} error: ${error.message}`);
  });
  queues.set(name, queue);
  return queue;
};

export const enqueueJob = async <T>(
  name: JobName,
  data: T,
  options: JobsOptions = {}
) => {
  if (!isQueueEnabled()) return null;
  try {
    const job = await getQueue(name).add(name, data, options);
    recordJob(name, 'queued');
    return job;
  } catch (error: any) {
    logger.error(`Failed to enqueue ${name} job: ${error?.message || error}`);
    return null;
  }
};

/** Queues an email when Redis is configured; otherwise sends it right away. */
export const queueEmail = async (options: SendEmailOptions): Promise<boolean> => {
  if (isQueueEnabled()) {
    const job = await enqueueJob<EmailJobData>('email', options);
    if (job) return true;
  }
  await sendEmailDirect(options);
  return false;
};

export const queueDocumentIngest = async (
  data: Omit<DocumentIngestJobData, 'bufferBase64'> & { buffer: Buffer }
) => {
  const payload: DocumentIngestJobData = {
    ...data,
    bufferBase64: data.buffer.toString('base64'),
  };
  return enqueueJob<DocumentIngestJobData>('document-ingest', payload);
};

export const queueImageGenerate = async (data: ImageGenerateJobData) =>
  enqueueJob<ImageGenerateJobData>('image-generate', data);

export interface JobStatus {
  jobId: string;
  state: string;
  userId?: string;
  result?: unknown;
  failedReason?: string;
}

export const getJobStatus = async (
  name: JobName,
  jobId: string
): Promise<JobStatus | null> => {
  if (!isQueueEnabled()) return null;
  try {
    const job = await getQueue(name).getJob(jobId);
    if (!job) return null;
    const state = await job.getState();
    return {
      jobId: String(job.id),
      state,
      userId: (job.data as { userId?: string })?.userId,
      result: job.returnvalue,
      failedReason: job.failedReason,
    };
  } catch (error: any) {
    logger.error(`Failed to read ${name} job ${jobId}: ${error?.message || error}`);
    return null;
  }
};

/**
 * Starts BullMQ workers in-process when Redis is configured. This keeps the
 * deployment simple while still giving retries, backoff, and job history.
 */
export const startJobWorkers = () => {
  if (!isQueueEnabled() || workers.length > 0) return;

  const handlers: Record<JobName, (data: any) => Promise<unknown>> = {
    email: processEmailJob,
    'document-ingest': processDocumentIngestJob,
    'image-generate': processImageGenerateJob,
  };

  for (const name of Object.keys(handlers) as JobName[]) {
    const worker = new Worker(
      name,
      async (job) => handlers[name](job.data),
      {
        connection: getRedisConnectionOptions(),
        concurrency: name === 'image-generate' ? 1 : 3,
      }
    );
    worker.on('completed', (job) => {
      recordJob(name, 'completed');
      logger.info(`Job completed: ${name}:${job.id}`);
    });
    worker.on('failed', (job, error) => {
      recordJob(name, 'failed');
      logger.error(`Job failed: ${name}:${job?.id}: ${error.message}`);
    });
    worker.on('error', (error) => {
      logger.error(`Worker ${name} error: ${error.message}`);
    });
    workers.push(worker);
  }
  logger.info('Background job workers started');
};

export const stopJobWorkers = async () => {
  await Promise.all(workers.map((worker) => worker.close()));
  workers.length = 0;
  await Promise.all(Array.from(queues.values()).map((queue) => queue.close()));
  queues.clear();
};

export { runQueuedJob };

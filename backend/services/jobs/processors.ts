import { sendEmailDirect } from '../../utils/sendEmail';
import { ingestDocument } from '../rag/ingest';
import { generateImageForUser } from '../images/generate';
import { recordJob } from '../../utils/metrics';
import type {
  DocumentIngestJobData,
  EmailJobData,
  ImageGenerateJobData,
} from './types';

export const processEmailJob = async (data: EmailJobData) => {
  await sendEmailDirect(data);
  return { sent: true };
};

export const processDocumentIngestJob = async (data: DocumentIngestJobData) => {
  const buffer = Buffer.from(data.bufferBase64, 'base64');
  const document = await ingestDocument({
    userId: data.userId,
    chatId: data.chatId ?? null,
    filename: data.filename,
    mimeType: data.mimeType,
    buffer,
  });
  return {
    documentId: document._id.toString(),
    filename: document.filename,
    chunkCount: document.chunkCount,
  };
};

export const processImageGenerateJob = async (data: ImageGenerateJobData) => {
  return generateImageForUser({
    userId: data.userId,
    prompt: data.prompt,
    size: data.size,
    quality: data.quality,
  });
};

export const runQueuedJob = async (name: string, data: unknown) => {
  try {
    let result: unknown;
    if (name === 'email') result = await processEmailJob(data as EmailJobData);
    else if (name === 'document-ingest') {
      result = await processDocumentIngestJob(data as DocumentIngestJobData);
    } else if (name === 'image-generate') {
      result = await processImageGenerateJob(data as ImageGenerateJobData);
    } else {
      throw new Error(`Unknown job type: ${name}`);
    }
    recordJob(name, 'completed');
    return result;
  } catch (error) {
    recordJob(name, 'failed');
    throw error;
  }
};

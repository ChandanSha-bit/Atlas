import type { SendEmailOptions } from '../../utils/sendEmail';

export type JobName = 'email' | 'document-ingest' | 'image-generate';

export interface EmailJobData extends SendEmailOptions {}

export interface DocumentIngestJobData {
  userId: string;
  chatId?: string | null;
  filename: string;
  mimeType: string;
  bufferBase64: string;
}

export interface ImageGenerateJobData {
  userId: string;
  prompt: string;
  size: string;
  quality: string;
}

export interface ImageGenerateJobResult {
  imageUrl: string;
  energy: number;
}

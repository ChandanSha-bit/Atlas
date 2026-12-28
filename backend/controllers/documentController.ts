import { Request, Response } from 'express';
import mongoose from 'mongoose';
import DocumentModel from '../models/Document';
import DocumentChunk from '../models/DocumentChunk';
import Chat from '../models/Chat';
import logger from '../utils/logger';
import {
  RagError,
  getDocumentKind,
  ingestDocument,
  MAX_FILE_SIZE_BYTES,
  sanitizeFilename,
} from '../services/rag';
import {
  getJobStatus,
  isQueueEnabled,
  queueDocumentIngest,
} from '../services/jobs';

const getErrorDetails = (error: unknown): { message: string; statusCode?: number } => {
  if (error instanceof RagError) {
    return { message: error.message, statusCode: error.statusCode };
  }
  if (error && typeof error === 'object') {
    const candidate = error as { message?: string; statusCode?: number; name?: string };
    if (candidate.name === 'CastError') {
      return { message: 'Invalid identifier.', statusCode: 400 };
    }
    return {
      message: candidate.message || 'Unexpected error.',
      statusCode: candidate.statusCode,
    };
  }
  return { message: 'Unexpected error.' };
};

export const uploadDocument = async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({
        success: false,
        message: 'No file uploaded. Send a file in the "file" field.',
      });
    }

    const userId = req.user!._id.toString();
    const rawChatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '';
    let chatId: string | null = null;

    if (rawChatId) {
      if (!mongoose.isValidObjectId(rawChatId)) {
        return res.status(400).json({ success: false, message: 'Invalid chat id.' });
      }
      const chat = await Chat.findById(rawChatId);
      if (!chat || chat.user.toString() !== req.user!.id) {
        return res.status(404).json({ success: false, message: 'Chat not found or access denied.' });
      }
      chatId = rawChatId;
    }

    // Validate basic file constraints before handing work to a background worker.
    const filename = sanitizeFilename(file.originalname);
    const kind = getDocumentKind(filename);
    if (!kind) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported file type. Upload a PDF, Markdown, text, CSV/JSON, or source code file.',
      });
    }
    if (!file.buffer || file.buffer.length === 0) {
      return res.status(400).json({ success: false, message: 'The uploaded file is empty.' });
    }
    if (file.buffer.length > MAX_FILE_SIZE_BYTES) {
      return res.status(413).json({ success: false, message: 'File is too large. Maximum size is 10 MB.' });
    }

    if (isQueueEnabled()) {
      const job = await queueDocumentIngest({
        userId,
        chatId,
        filename,
        mimeType: file.mimetype || 'application/octet-stream',
        buffer: file.buffer,
      });
      if (job) {
        return res.status(202).json({
          success: true,
          message: 'Document upload accepted and is being indexed.',
          data: {
            _id: String(job.id),
            jobId: String(job.id),
            filename,
            title: filename,
            kind,
            size: file.buffer.length,
            chunkCount: 0,
            status: 'processing',
          },
        });
      }
    }

    const document = await ingestDocument({
      userId,
      chatId,
      filename,
      mimeType: file.mimetype,
      buffer: file.buffer,
    });

    res.status(201).json({
      success: true,
      data: document,
      message: 'Document uploaded and indexed successfully.',
    });
  } catch (error) {
    const { message, statusCode } = getErrorDetails(error);
    if (!statusCode || statusCode >= 500) {
      logger.error(`uploadDocument error: ${message}`, { requestId: req.requestId });
    }
    res.status(statusCode || 500).json({ success: false, message });
  }
};

export const getDocumentJobStatus = async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId || '');
    if (!jobId || !/^[A-Za-z0-9_-]+$/.test(jobId)) {
      return res.status(400).json({ success: false, message: 'Invalid job id.' });
    }
    const status = await getJobStatus('document-ingest', jobId);
    if (!status || status.userId !== req.user!.id) {
      return res.status(404).json({ success: false, message: 'Document job not found.' });
    }
    res.status(200).json({
      success: true,
      data: {
        jobId: status.jobId,
        state: status.state,
        result: status.result,
        error: status.failedReason || undefined,
      },
    });
  } catch (error) {
    const { message, statusCode } = getErrorDetails(error);
    res.status(statusCode || 500).json({ success: false, message });
  }
};

export const listDocuments = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = { user: req.user!._id };
    const rawChatId = typeof req.query.chatId === 'string' ? req.query.chatId.trim() : '';

    if (rawChatId) {
      if (!mongoose.isValidObjectId(rawChatId)) {
        return res.status(400).json({ success: false, message: 'Invalid chat id.' });
      }
      filter.$or = [{ chatId: rawChatId }, { chatId: null }];
    } else {
      // New chats only see library (unattached) documents.
      filter.chatId = null;
    }

    const documents = await DocumentModel.find(filter).sort({ createdAt: -1 });
    res.status(200).json({ success: true, count: documents.length, data: documents });
  } catch (error) {
    const { message, statusCode } = getErrorDetails(error);
    if (!statusCode || statusCode >= 500) {
      logger.error(`listDocuments error: ${message}`, { requestId: req.requestId });
    }
    res.status(statusCode || 500).json({ success: false, message });
  }
};

export const deleteDocument = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    const document = await DocumentModel.findOne({ _id: id, user: req.user!._id });
    if (!document) {
      return res.status(404).json({ success: false, message: 'Document not found.' });
    }

    await Promise.all([
      DocumentChunk.deleteMany({ document: document._id, user: req.user!._id }),
      DocumentModel.deleteOne({ _id: document._id, user: req.user!._id }),
    ]);

    res.status(200).json({ success: true, message: 'Document deleted.' });
  } catch (error) {
    const { message, statusCode } = getErrorDetails(error);
    if (!statusCode || statusCode >= 500) {
      logger.error(`deleteDocument error: ${message}`, { requestId: req.requestId });
    }
    res.status(statusCode || 500).json({ success: false, message });
  }
};

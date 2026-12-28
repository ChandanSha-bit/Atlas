import { Request, Response } from 'express';
import mongoose from 'mongoose';
import DocumentModel from '../models/Document';
import DocumentChunk from '../models/DocumentChunk';
import Chat from '../models/Chat';
import logger from '../utils/logger';
import { RagError, ingestDocument } from '../services/rag';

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

    const document = await ingestDocument({
      userId,
      chatId,
      filename: file.originalname,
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
      logger.error(`uploadDocument error: ${message}`);
    }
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
      logger.error(`listDocuments error: ${message}`);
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
      logger.error(`deleteDocument error: ${message}`);
    }
    res.status(statusCode || 500).json({ success: false, message });
  }
};

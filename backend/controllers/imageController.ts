import { Request, Response } from 'express';
import Chat from '../models/Chat';
import {
  generateImageForUser,
  getImageAccessError,
  getImageClient,
  ImageGenerationError,
} from '../services/images';
import {
  getJobStatus,
  isQueueEnabled,
  queueImageGenerate,
} from '../services/jobs';

export const generateImage = async (req: Request, res: Response) => {
  try {
    if (!getImageClient()) {
      return res.status(503).json({
        success: false,
        message: 'Image generation is coming soon! This feature is not yet available.',
      });
    }

    const { prompt, size = '1024x1024', quality = 'standard' } = req.body;

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ success: false, message: 'Please provide a prompt' });
    }

    const user = req.user!;
    const accessError = getImageAccessError(user);
    if (accessError) {
      const status = user.subscriptionTier === 'free' ? 403 : 503;
      return res.status(status).json({ success: false, message: accessError });
    }

    if (isQueueEnabled()) {
      const job = await queueImageGenerate({
        userId: user._id.toString(),
        prompt: prompt.trim(),
        size,
        quality,
      });
      if (job) {
        return res.status(202).json({
          success: true,
          message: 'Image generation started.',
          data: { jobId: String(job.id), status: 'queued' },
        });
      }
    }

    const result = await generateImageForUser({
      userId: user._id.toString(),
      prompt: prompt.trim(),
      size,
      quality,
    });

    res.status(200).json({
      success: true,
      data: result.imageUrl,
      energy: result.energy,
    });
  } catch (error: any) {
    const statusCode =
      error instanceof ImageGenerationError ? error.statusCode : 500;
    res.status(statusCode).json({ success: false, message: error.message });
  }
};

export const getImageJobStatus = async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId || '');
    if (!jobId || !/^[A-Za-z0-9_-]+$/.test(jobId)) {
      return res.status(400).json({ success: false, message: 'Invalid job id.' });
    }
    const status = await getJobStatus('image-generate', jobId);
    if (!status || status.userId !== req.user!.id) {
      return res.status(404).json({ success: false, message: 'Image job not found.' });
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
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getImageHistory = async (req: Request, res: Response) => {
  try {
    const chats = await Chat.find(
      { user: req.user!.id, 'messages.type': 'image' },
      { title: 1, 'messages.$': 1, lastActive: 1 }
    ).sort({ lastActive: -1 });

    const images = chats
      .map((chat) => {
        const imageMsgs = chat.messages.filter((m: any) => m.type === 'image');
        return imageMsgs.map((m: any) => ({
          _id: m._id,
          imageUrl: m.imageUrl,
          prompt: m.content,
          timestamp: m.timestamp,
          chatId: chat._id,
          chatTitle: chat.title,
        }));
      })
      .flat()
      .sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    res.status(200).json({ success: true, count: images.length, data: images });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

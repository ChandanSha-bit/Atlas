import { Request, Response } from 'express';
import Chat from '../models/Chat';
import User from '../models/User';
import logger from '../utils/logger';
import { getCache, setCache, delCache, clearPattern } from '../config/redis';
import {
  AIModelInfo,
  ChatTurn,
  DEFAULT_MODEL_ID,
  DEFAULT_PERSONA_ID,
  MAX_SYSTEM_PROMPT_LENGTH,
  buildChatContext,
  completeChat,
  getAvailableModels,
  getModelInfo,
  getPersona,
  getPublicPersonas,
  isModelAvailable,
  resolveSystemPrompt,
  streamChat,
  summarizeConversation,
} from '../services/ai';
import { RagSource, retrieveRelevantChunks } from '../services/rag';

interface ChatSettingsSource {
  modelId?: string | null;
  persona?: string | null;
  systemPrompt?: string | null;
}

interface ResolvedChatSettings {
  model: AIModelInfo;
  persona: string;
  systemPrompt: string;
}

const resolveChatSettings = (
  body: Record<string, any>,
  existing: ChatSettingsSource = {}
): { settings?: ResolvedChatSettings; error?: string } => {
  let model: AIModelInfo;

  if (body.model !== undefined) {
    if (typeof body.model !== 'string') {
      return { error: 'Invalid model selection.' };
    }
    const requested = getModelInfo(body.model);
    if (!requested || !isModelAvailable(requested.id)) {
      return { error: `Model "${body.model}" is not available.` };
    }
    model = requested;
  } else {
    const existingModel = getModelInfo(existing.modelId);
    if (existingModel && isModelAvailable(existingModel.id)) {
      model = existingModel;
    } else {
      model = getModelInfo(DEFAULT_MODEL_ID)!;
    }
  }

  let persona: string;
  if (body.persona !== undefined) {
    if (typeof body.persona !== 'string' || !getPersona(body.persona)) {
      return { error: 'Invalid persona selection.' };
    }
    persona = body.persona;
  } else if (existing.persona && getPersona(existing.persona)) {
    persona = existing.persona;
  } else {
    persona = DEFAULT_PERSONA_ID;
  }

  let systemPrompt: string;
  if (body.systemPrompt !== undefined) {
    if (typeof body.systemPrompt !== 'string') {
      return { error: 'Invalid custom instructions.' };
    }
    systemPrompt = body.systemPrompt.trim();
    if (systemPrompt.length > MAX_SYSTEM_PROMPT_LENGTH) {
      return {
        error: `Custom instructions cannot exceed ${MAX_SYSTEM_PROMPT_LENGTH} characters.`,
      };
    }
  } else {
    systemPrompt = (existing.systemPrompt || '').trim();
  }

  if (persona === 'custom' && !systemPrompt) {
    return { error: 'Custom persona requires instructions.' };
  }

  return { settings: { model, persona, systemPrompt } };
};

interface ModelContext {
  messages: ChatTurn[];
  sources: RagSource[];
}

const mergeRagPrompt = (messages: ChatTurn[], ragPrompt: string): ChatTurn[] => {
  if (!ragPrompt) return messages;
  const next = messages.map((message) => ({ ...message }));
  if (next.length > 0 && next[0].role === 'system') {
    next[0] = { role: 'system', content: `${next[0].content}\n\n${ragPrompt}` };
  } else {
    next.unshift({ role: 'system', content: ragPrompt });
  }
  return next;
};

/**
 * Builds the LLM context for a chat, folding older turns into a rolling summary
 * whenever the conversation exceeds the token budget, and injects retrieved
 * excerpts from the user's uploaded documents when relevant.
 */
const buildModelContext = async (
  chat: any,
  persona: string
): Promise<ModelContext> => {
  const systemPrompt = resolveSystemPrompt(persona, chat.systemPrompt);
  let summary: string = chat.contextSummary || '';
  let summarizedCount: number = chat.summarizedCount || 0;

  let context = buildChatContext({
    messages: chat.messages,
    systemPrompt,
    summary,
    summarizedCount,
  });

  if (context.overflow.length > 0) {
    try {
      const updatedSummary = await summarizeConversation(context.overflow, summary);
      if (updatedSummary) {
        summary = updatedSummary;
        summarizedCount = context.overflowEndIndex;
        chat.contextSummary = summary;
        chat.summarizedCount = summarizedCount;
        context = buildChatContext({
          messages: chat.messages,
          systemPrompt,
          summary,
          summarizedCount,
        });
      }
    } catch (error: any) {
      logger.warn(`Context summarization failed: ${error.message}`);
    }
  }

  let messages = context.messages;
  let sources: RagSource[] = [];

  const latestUserMessage = [...chat.messages]
    .reverse()
    .find(
      (message: any) =>
        message.role === 'user' &&
        message.type !== 'image' &&
        typeof message.content === 'string' &&
        message.content.trim()
    );

  if (latestUserMessage) {
    try {
      const rag = await retrieveRelevantChunks({
        userId: chat.user?.toString?.() || '',
        chatId: chat._id ? chat._id.toString() : null,
        query: latestUserMessage.content,
      });
      if (rag.prompt) {
        messages = mergeRagPrompt(messages, rag.prompt);
        sources = rag.sources;
      }
    } catch (error: any) {
      logger.warn(`Document retrieval failed: ${error.message}`);
    }
  }

  return { messages, sources };
};

export const sendMessage = async (req: Request, res: Response) => {
  try {
    const { message, chatId } = req.body;
    const user = req.user!;
    const currentEnergy = user.energy ?? 100;

    if (user.subscriptionTier === 'free' && currentEnergy < 2) {
      return res.status(403).json({
        success: false,
        message: 'Neural energy depleted. Upgrade to Pro for unlimited synthesis.',
      });
    }

    let chat;
    if (chatId) {
      chat = await Chat.findById(chatId);
      if (!chat || chat.user.toString() !== user.id) {
        return res.status(404).json({ success: false, message: 'Chat session not found.' });
      }
    }

    const resolved = resolveChatSettings(
      req.body,
      chat
        ? { modelId: chat.modelId, persona: chat.persona, systemPrompt: chat.systemPrompt }
        : {}
    );
    if (resolved.error) {
      return res.status(400).json({ success: false, message: resolved.error });
    }
    const { model, persona, systemPrompt } = resolved.settings!;

    if (!chat) {
      chat = await Chat.create({
        user: user._id,
        messages: [],
        modelId: model.id,
        persona,
        systemPrompt,
      });
    } else {
      chat.modelId = model.id;
      chat.persona = persona;
      chat.systemPrompt = systemPrompt;
    }

    chat.messages.push({ role: 'user', content: message });

    if (chat.messages.length === 1) {
      chat.title = message.length > 60 ? message.slice(0, 57) + '...' : message;
    }

    const { messages: contextMessages, sources } = await buildModelContext(chat, persona);
    const aiMessage = await completeChat({ modelId: model.id, messages: contextMessages });

    chat.messages.push({
      role: 'assistant',
      content: aiMessage,
      modelId: model.id,
      ...(sources.length > 0 ? { sources } : {}),
    });
    chat.lastActive = new Date();
    await chat.save();

    await clearPattern(`chats:${user.id}:*`);
    await delCache(`chat:${user.id}:${chat._id}`);

    let newEnergy = currentEnergy;
    if (user.subscriptionTier === 'free') {
      const updated = await User.findByIdAndUpdate(
        user._id,
        { $inc: { energy: -2 } },
        { returnDocument: 'after', select: 'energy' }
      );
      newEnergy = updated?.energy ?? currentEnergy - 2;
    }

    res.status(200).json({
      success: true,
      data: chat,
      energy: newEnergy,
      ...(sources.length > 0 ? { sources } : {}),
    });
  } catch (error: any) {
    logger.error(`sendMessage error: ${error.message}`);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const streamMessage = async (req: Request, res: Response) => {
  const sendEvent = (payload: Record<string, unknown>) => {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  let clientAborted = false;
  const onClose = () => {
    if (!res.writableEnded) {
      clientAborted = true;
    }
  };
  // Listen on the response (not the request): req 'close' fires once the
  // request body has been consumed, while res 'close' fires on disconnect.
  res.on?.('close', onClose);

  try {
    const { message, chatId } = req.body;
    const regenerate = req.body.regenerate === true;
    const editMessageId =
      typeof req.body.editMessageId === 'string' ? req.body.editMessageId.trim() : '';
    const user = req.user!;
    const currentEnergy = user.energy ?? 100;

    if (user.subscriptionTier === 'free' && currentEnergy < 2) {
      return res.status(403).json({
        success: false,
        message: 'Neural energy depleted. Upgrade to Pro for unlimited synthesis.',
      });
    }

    const trimmedMessage = typeof message === 'string' ? message.trim() : '';
    if (!regenerate) {
      if (!trimmedMessage) {
        return res.status(400).json({ success: false, message: 'Message is required.' });
      }
      if (trimmedMessage.length > 20000) {
        return res.status(400).json({
          success: false,
          message: 'Message is too long (maximum 20,000 characters).',
        });
      }
    }

    let chat;
    if (chatId) {
      chat = await Chat.findById(chatId);
      if (!chat || chat.user.toString() !== user.id) {
        return res.status(404).json({ success: false, message: 'Chat session not found.' });
      }
    } else if (regenerate || editMessageId) {
      return res.status(400).json({
        success: false,
        message: 'A chat id is required for this action.',
      });
    }

    const resolved = resolveChatSettings(
      req.body,
      chat
        ? { modelId: chat.modelId, persona: chat.persona, systemPrompt: chat.systemPrompt }
        : {}
    );
    if (resolved.error) {
      return res.status(400).json({ success: false, message: resolved.error });
    }
    const { model, persona, systemPrompt } = resolved.settings!;

    if (!chat) {
      chat = await Chat.create({
        user: user._id,
        messages: [],
        modelId: model.id,
        persona,
        systemPrompt,
      });
    } else {
      chat.modelId = model.id;
      chat.persona = persona;
      chat.systemPrompt = systemPrompt;
    }

    if (regenerate) {
      let lastAssistantIndex = -1;
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        if (chat.messages[i].role === 'assistant') {
          lastAssistantIndex = i;
          break;
        }
      }
      if (lastAssistantIndex < 0) {
        return res.status(400).json({ success: false, message: 'Nothing to regenerate yet.' });
      }
      chat.messages.splice(lastAssistantIndex);
      const hasUserMessage = chat.messages.some(
        (entry: any) => entry.role === 'user' && entry.type !== 'image'
      );
      if (!hasUserMessage) {
        return res.status(400).json({ success: false, message: 'No user message to regenerate from.' });
      }
    } else if (editMessageId) {
      const editIndex = chat.messages.findIndex(
        (entry: any) =>
          String(entry._id) === editMessageId && entry.role === 'user'
      );
      if (editIndex < 0) {
        return res.status(404).json({ success: false, message: 'Message not found.' });
      }
      chat.messages.splice(editIndex);
      chat.messages.push({ role: 'user', content: trimmedMessage });
      if (editIndex === 0) {
        chat.title =
          trimmedMessage.length > 60 ? trimmedMessage.slice(0, 57) + '...' : trimmedMessage;
      }
    } else {
      chat.messages.push({ role: 'user', content: trimmedMessage });
      if (chat.messages.length === 1) {
        chat.title =
          trimmedMessage.length > 60 ? trimmedMessage.slice(0, 57) + '...' : trimmedMessage;
      }
    }

    const { messages: contextMessages, sources } = await buildModelContext(chat, persona);
    const createdUserMessage =
      !regenerate && chat.messages.length > 0
        ? chat.messages[chat.messages.length - 1]
        : null;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    sendEvent({
      type: 'meta',
      chatId: chat._id,
      model: model.id,
      persona,
      ...(createdUserMessage?._id ? { userMessageId: String(createdUserMessage._id) } : {}),
      ...(sources.length > 0 ? { sources } : {}),
    });

    let fullContent = '';
    for await (const delta of streamChat({ modelId: model.id, messages: contextMessages })) {
      if (clientAborted) {
        break;
      }
      if (delta) {
        fullContent += delta;
        sendEvent({ type: 'delta', content: delta });
      }
    }

    let createdAssistantMessage: any = null;
    if (fullContent) {
      chat.messages.push({
        role: 'assistant',
        content: fullContent,
        modelId: model.id,
        ...(sources.length > 0 ? { sources } : {}),
      });
      createdAssistantMessage = chat.messages[chat.messages.length - 1];
    }
    chat.lastActive = new Date();
    await chat.save();

    await clearPattern(`chats:${user.id}:*`);
    await delCache(`chat:${user.id}:${chat._id}`);

    let newEnergy = currentEnergy;
    if (user.subscriptionTier === 'free' && fullContent) {
      const updated = await User.findByIdAndUpdate(
        user._id,
        { $inc: { energy: -2 } },
        { returnDocument: 'after', select: 'energy' }
      );
      newEnergy = updated?.energy ?? currentEnergy - 2;
    }

    if (!clientAborted) {
      sendEvent({
        type: 'done',
        chatId: chat._id,
        energy: newEnergy,
        title: chat.title,
        ...(createdAssistantMessage?._id
          ? { assistantMessageId: String(createdAssistantMessage._id) }
          : {}),
      });
    }
    if (!res.writableEnded) {
      res.end();
    }
  } catch (error: any) {
    logger.error(`streamMessage error: ${error.message}`);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: error.message });
    } else if (!clientAborted) {
      sendEvent({ type: 'error', message: error.message });
      if (!res.writableEnded) {
        res.end();
      }
    }
  } finally {
    res.off?.('close', onClose);
  }
};

export const getChatOptions = async (_req: Request, res: Response) => {
  try {
    res.status(200).json({
      success: true,
      data: {
        models: getAvailableModels(),
        personas: getPublicPersonas(),
        defaultModel: DEFAULT_MODEL_ID,
        defaultPersona: DEFAULT_PERSONA_ID,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const updateChatSettings = async (req: Request, res: Response) => {
  try {
    const chat = await Chat.findById(req.params.id);
    if (!chat || chat.user.toString() !== req.user!.id) {
      return res.status(404).json({ success: false, message: 'Chat not found or access denied.' });
    }

    const resolved = resolveChatSettings(req.body, {
      modelId: chat.modelId,
      persona: chat.persona,
      systemPrompt: chat.systemPrompt,
    });
    if (resolved.error) {
      return res.status(400).json({ success: false, message: resolved.error });
    }

    const { model, persona, systemPrompt } = resolved.settings!;
    chat.modelId = model.id;
    chat.persona = persona;
    chat.systemPrompt = systemPrompt;
    await chat.save();

    await clearPattern(`chats:${req.user!.id}:*`);
    await delCache(`chat:${req.user!.id}:${chat._id}`);

    res.status(200).json({ success: true, data: chat });
  } catch (error: any) {
    logger.error(`updateChatSettings error: ${error.message}`);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getUserChats = async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 30));
    const skip = (page - 1) * limit;
    const cacheKey = `chats:${req.user!.id}:${page}:${limit}`;

    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(JSON.parse(cached));
    }

    const [chats, total] = await Promise.all([
      Chat.find({ user: req.user!.id })
        .sort({ lastActive: -1 })
        .skip(skip)
        .limit(limit),
      Chat.countDocuments({ user: req.user!.id }),
    ]);

    const result = {
      success: true,
      count: chats.length,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      data: chats,
    };

    await setCache(cacheKey, JSON.stringify(result), 60);
    res.status(200).json(result);
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getChatById = async (req: Request, res: Response) => {
  try {
    const cacheKey = `chat:${req.user!.id}:${req.params.id}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.status(200).json(JSON.parse(cached));
    }

    const chat = await Chat.findById(req.params.id);
    if (!chat || chat.user.toString() !== req.user!.id) {
      return res.status(404).json({ success: false, message: 'Chat not found' });
    }

    const result = { success: true, data: chat };
    await setCache(cacheKey, JSON.stringify(result), 60);
    res.status(200).json(result);
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteChat = async (req: Request, res: Response) => {
  try {
    const chat = await Chat.findById(req.params.id);
    if (!chat || chat.user.toString() !== req.user!.id) {
      return res.status(404).json({ success: false, message: 'Chat not found or access denied.' });
    }
    await Chat.findByIdAndDelete(req.params.id);

    await clearPattern(`chats:${req.user!.id}:*`);
    await delCache(`chat:${req.user!.id}:${req.params.id}`);

    res.status(200).json({ success: true, message: 'Conversation deleted.' });
  } catch (error: any) {
    logger.error(`deleteChat error: ${error.message}`);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const renameChat = async (req: Request, res: Response) => {
  try {
    const { title } = req.body;
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Title is required.' });
    }

    const chat = await Chat.findById(req.params.id);
    if (!chat || chat.user.toString() !== req.user!.id) {
      return res.status(404).json({ success: false, message: 'Chat not found or access denied.' });
    }

    chat.title = title.trim();
    await chat.save();

    await clearPattern(`chats:${req.user!.id}:*`);
    await delCache(`chat:${req.user!.id}:${chat._id}`);

    res.status(200).json({ success: true, data: chat });
  } catch (error: any) {
    logger.error(`renameChat error: ${error.message}`);
    res.status(500).json({ success: false, message: error.message });
  }
};

export const saveImageMessage = async (req: Request, res: Response) => {
  try {
    const { prompt, imageUrl, chatId } = req.body;

    if (!prompt || !imageUrl) {
      return res.status(400).json({ success: false, message: 'Prompt and imageUrl are required.' });
    }

    let chat;
    if (chatId) {
      chat = await Chat.findById(chatId);
      if (!chat || chat.user.toString() !== req.user!.id) {
        return res.status(404).json({ success: false, message: 'Chat not found' });
      }
    } else {
      chat = await Chat.create({
        user: req.user!._id,
        title: prompt.length > 60 ? prompt.slice(0, 57) + '...' : prompt,
        messages: [],
      });
    }

    chat.messages.push({ role: 'user', content: prompt });
    chat.messages.push({ role: 'assistant', content: 'Generated image', type: 'image', imageUrl });
    chat.lastActive = new Date();
    await chat.save();

    await clearPattern(`chats:${req.user!.id}:*`);
    await delCache(`chat:${req.user!.id}:${chat._id}`);

    res.status(200).json({ success: true, data: chat });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

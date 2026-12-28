import { describe, it, expect, mock, beforeEach, beforeAll } from 'bun:test';

const mockGroqCreate = mock(async () => ({
  choices: [{ message: { content: 'Hello from AI' } }],
}));

const mockChatFindById = mock(async () => null as any);
const mockChatCreate = mock(async () => null as any);
const mockUserFindByIdAndUpdate = mock(async () => ({ energy: 98 }));

const mockGetCache = mock(async () => null as string | null);
const mockSetCache = mock(async () => {});
const mockDelCache = mock(async () => {});
const mockClearPattern = mock(async () => {});
const mockRetrieveRelevantChunks = mock(async (_options: any) => ({
  chunks: [] as any[],
  sources: [] as any[],
  prompt: '',
}));

mock.module('../services/rag', () => ({
  retrieveRelevantChunks: mockRetrieveRelevantChunks,
}));

mock.module('groq-sdk', () => ({
  default: class MockGroq {
    chat = { completions: { create: mockGroqCreate } };
  },
}));

mock.module('../models/Chat', () => ({
  default: {
    findById: mockChatFindById,
    create: mockChatCreate,
    find: mock(async () => []),
    countDocuments: mock(async () => 0),
    findByIdAndDelete: mock(async () => null),
  },
}));

mock.module('../models/User', () => ({
  default: {
    findByIdAndUpdate: mockUserFindByIdAndUpdate,
  },
}));

mock.module('../config/redis', () => ({
  getCache: mockGetCache,
  setCache: mockSetCache,
  delCache: mockDelCache,
  clearPattern: mockClearPattern,
}));

mock.module('../utils/logger', () => ({
  default: {
    info: () => {},
    warn: () => {},
    error: () => {},
  },
}));

let sendMessage: typeof import('../controllers/chatController').sendMessage;
let streamMessage: typeof import('../controllers/chatController').streamMessage;
let getChatById: typeof import('../controllers/chatController').getChatById;
let getChatOptions: typeof import('../controllers/chatController').getChatOptions;
let updateChatSettings: typeof import('../controllers/chatController').updateChatSettings;
let saveImageMessage: typeof import('../controllers/chatController').saveImageMessage;

beforeAll(async () => {
  ({ sendMessage, streamMessage, getChatById, getChatOptions, updateChatSettings, saveImageMessage } = await import('../controllers/chatController'));
});

function createMockRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('chatController', () => {
  beforeEach(() => {
    mockGroqCreate.mockClear();
    mockChatFindById.mockClear();
    mockChatCreate.mockClear();
    mockUserFindByIdAndUpdate.mockClear();
    mockGetCache.mockClear();
    mockSetCache.mockClear();
    mockDelCache.mockClear();
    mockClearPattern.mockClear();
    mockRetrieveRelevantChunks.mockClear();
    mockRetrieveRelevantChunks.mockResolvedValue({ chunks: [], sources: [], prompt: '' });
  });

  describe('sendMessage', () => {
    it('returns 403 when free user has insufficient energy', async () => {
      const req: any = {
        body: { message: 'Hi' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 1 },
      };
      const res = createMockRes();

      await sendMessage(req, res);

      expect(res.statusCode).toBe(403);
      expect(res.body.success).toBe(false);
      expect(mockGroqCreate).not.toHaveBeenCalled();
    });

    it('returns 404 when chatId belongs to a different user', async () => {
      mockChatFindById.mockResolvedValueOnce({
        _id: 'chat-99',
        user: { toString: () => 'other-user' },
        messages: [],
      });

      const req: any = {
        body: { message: 'Hi', chatId: 'chat-99' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 50 },
      };
      const res = createMockRes();

      await sendMessage(req, res);

      expect(res.statusCode).toBe(404);
      expect(res.body.success).toBe(false);
      expect(mockGroqCreate).not.toHaveBeenCalled();
    });

    it('creates chat, deducts energy, and invalidates user-scoped cache', async () => {
      const savedChat = {
        _id: 'chat-1',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(savedChat);

      const req: any = {
        body: { message: 'Explain TypeScript generics' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
      };
      const res = createMockRes();

      await sendMessage(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.energy).toBe(98);
      expect(savedChat.messages.length).toBe(2);
      expect(mockClearPattern).toHaveBeenCalledWith('chats:user-1:*');
      expect(mockDelCache).toHaveBeenCalledWith('chat:user-1:chat-1');
    });

    it('routes to the requested model and applies persona system prompt', async () => {
      const savedChat = {
        _id: 'chat-2',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(savedChat);

      const req: any = {
        body: { message: 'Write a function', model: 'qwen-2.5-coder-32b', persona: 'coder' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
      };
      const res = createMockRes();

      await sendMessage(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockChatCreate).toHaveBeenCalledWith(
        expect.objectContaining({ modelId: 'qwen-2.5-coder-32b', persona: 'coder' })
      );
      expect(savedChat.messages[1].modelId).toBe('qwen-2.5-coder-32b');

      const callArg = (mockGroqCreate.mock.calls[0] as any)[0];
      expect(callArg.model).toBe('qwen-2.5-coder-32b');
      expect(callArg.messages[0].role).toBe('system');
      expect(callArg.messages[0].content).toContain('software engineer');
    });

    it('rejects unavailable models with 400', async () => {
      const req: any = {
        body: { message: 'Hi', model: 'unknown-model' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
      };
      const res = createMockRes();

      await sendMessage(req, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
      expect(mockGroqCreate).not.toHaveBeenCalled();
    });

    it('rejects a custom persona without instructions', async () => {
      const req: any = {
        body: { message: 'Hi', persona: 'custom' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
      };
      const res = createMockRes();

      await sendMessage(req, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toContain('Custom persona');
    });
  });

  describe('streamMessage', () => {
    it('streams SSE deltas, persists assistant message, and deducts energy', async () => {
      const savedChat = {
        _id: 'chat-stream-1',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(savedChat);
      mockGroqCreate.mockResolvedValueOnce((async function* () {
        yield { choices: [{ delta: { content: 'Hello ' } }] };
        yield { choices: [{ delta: { content: 'world' } }] };
      })() as any);

      const chunks: string[] = [];
      const req: any = {
        body: { message: 'Stream test' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
        on: () => {},
        off: () => {},
      };
      const res: any = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: () => {},
        flushHeaders() { this.headersSent = true; },
        write(data: string) { chunks.push(data); },
        end() { this.writableEnded = true; },
        status(code: number) { this.statusCode = code; return this; },
        json(payload: any) { this.body = payload; return this; },
      };

      await streamMessage(req, res);

      expect(res.writableEnded).toBe(true);
      expect(savedChat.messages.length).toBe(2);
      expect(savedChat.messages[1].content).toBe('Hello world');
      expect(chunks.some((c) => c.includes('"type":"delta"') && c.includes('Hello '))).toBe(true);
      expect(chunks.some((c) => c.includes('"type":"done"') && c.includes('"energy":98'))).toBe(true);
      expect(mockClearPattern).toHaveBeenCalledWith('chats:user-1:*');
      expect(mockDelCache).toHaveBeenCalledWith('chat:user-1:chat-stream-1');
    });

    it('streams with selected model and custom persona instructions', async () => {
      const savedChat = {
        _id: 'chat-stream-2',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        modelId: 'llama-3.1-8b-instant',
        persona: 'custom',
        systemPrompt: 'Always answer like a pirate.',
        contextSummary: '',
        summarizedCount: 0,
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(savedChat);
      mockGroqCreate.mockResolvedValueOnce((async function* () {
        yield { choices: [{ delta: { content: 'Pirate reply' } }] };
      })() as any);

      const chunks: string[] = [];
      const req: any = {
        body: {
          message: 'Ahoy',
          model: 'llama-3.1-8b-instant',
          persona: 'custom',
          systemPrompt: 'Always answer like a pirate.',
        },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
        on: () => {},
        off: () => {},
      };
      const res: any = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: () => {},
        flushHeaders() { this.headersSent = true; },
        write(data: string) { chunks.push(data); },
        end() { this.writableEnded = true; },
        status(code: number) { this.statusCode = code; return this; },
        json(payload: any) { this.body = payload; return this; },
      };

      await streamMessage(req, res);

      const callArg = (mockGroqCreate.mock.calls[0] as any)[0];
      expect(callArg.model).toBe('llama-3.1-8b-instant');
      expect(callArg.messages[0]).toEqual({ role: 'system', content: 'Always answer like a pirate.' });
      expect(chunks.some((c) => c.includes('"type":"meta"') && c.includes('"model":"llama-3.1-8b-instant"'))).toBe(true);
      expect(chunks.some((c) => c.includes('"type":"meta"') && c.includes('"persona":"custom"'))).toBe(true);
      expect(savedChat.messages[1].modelId).toBe('llama-3.1-8b-instant');
    });

    it('injects retrieved document context and streams source references', async () => {
      const savedChat = {
        _id: 'chat-rag-1',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(savedChat);
      mockRetrieveRelevantChunks.mockResolvedValueOnce({
        chunks: [
          {
            documentId: 'doc-1',
            title: 'handbook.pdf',
            filename: 'handbook.pdf',
            chunkIndex: 0,
            content: 'Refunds are available within 30 days of purchase.',
            tokens: 10,
            score: 0.92,
            similarity: 0.9,
            lexical: 0.8,
          },
        ],
        sources: [
          {
            documentId: 'doc-1',
            title: 'handbook.pdf',
            filename: 'handbook.pdf',
            chunkIndex: 0,
            snippet: 'Refunds are available within 30 days of purchase.',
            score: 0.92,
          },
        ],
        prompt: 'RAG SYSTEM PROMPT\n[1] handbook.pdf (chunk 1)\nRefunds are available within 30 days of purchase.',
      });
      mockGroqCreate.mockResolvedValueOnce((async function* () {
        yield { choices: [{ delta: { content: 'Within 30 days [1].' } }] };
      })() as any);

      const chunks: string[] = [];
      const req: any = {
        body: { message: 'What is the refund policy?' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
        on: () => {},
        off: () => {},
      };
      const res: any = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: () => {},
        flushHeaders() { this.headersSent = true; },
        write(data: string) { chunks.push(data); },
        end() { this.writableEnded = true; },
        status(code: number) { this.statusCode = code; return this; },
        json(payload: any) { this.body = payload; return this; },
      };

      await streamMessage(req, res);

      expect(mockRetrieveRelevantChunks).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          chatId: 'chat-rag-1',
          query: 'What is the refund policy?',
        })
      );
      const callArg = (mockGroqCreate.mock.calls[0] as any)[0];
      expect(callArg.messages[0].role).toBe('system');
      expect(callArg.messages[0].content).toContain('RAG SYSTEM PROMPT');
      expect(savedChat.messages[1].sources).toEqual([
        expect.objectContaining({ documentId: 'doc-1', title: 'handbook.pdf', chunkIndex: 0 }),
      ]);
      expect(chunks.some((c) => c.includes('"type":"meta"') && c.includes('"handbook.pdf"'))).toBe(true);
    });

    it('stops when the client disconnects and keeps the partial response', async () => {
      const savedChat = {
        _id: 'chat-stream-abort',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(savedChat);
      mockGroqCreate.mockResolvedValueOnce((async function* () {
        yield { choices: [{ delta: { content: 'Partial ' } }] };
        yield { choices: [{ delta: { content: 'should not arrive' } }] };
      })() as any);

      const chunks: string[] = [];
      let closeHandler: (() => void) | undefined;
      const req: any = {
        body: { message: 'Stream and stop' },
        user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
        on: () => {},
        off: () => {},
      };
      const res: any = {
        statusCode: 200,
        headersSent: false,
        writableEnded: false,
        setHeader: () => {},
        flushHeaders() { this.headersSent = true; },
        on(event: string, cb: () => void) {
          if (event === 'close') closeHandler = cb;
        },
        off() {},
        write(data: string) {
          chunks.push(data);
          if (data.includes('"type":"delta"') && closeHandler) {
            closeHandler();
          }
        },
        end() { this.writableEnded = true; },
        status(code: number) { this.statusCode = code; return this; },
        json(payload: any) { this.body = payload; return this; },
      };

      await streamMessage(req, res);

      expect(res.writableEnded).toBe(true);
      expect(savedChat.messages.length).toBe(2);
      expect(savedChat.messages[1].content).toBe('Partial ');
      expect(chunks.some((c) => c.includes('should not arrive'))).toBe(false);
      expect(chunks.some((c) => c.includes('"type":"done"'))).toBe(false);
    });

    it('summarizes older turns when the conversation exceeds the context budget', async () => {
      const previousBudget = process.env.CONTEXT_TOKEN_BUDGET;
      process.env.CONTEXT_TOKEN_BUDGET = '500';
      try {
        const history = Array.from({ length: 12 }, (_, i) => ({
          role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
          content: `Turn ${i}: ${'conversation detail '.repeat(10)}`,
        }));
        const savedChat = {
          _id: 'chat-stream-3',
          user: { toString: () => 'user-1' },
          title: 'Long chat',
          messages: [...history],
          modelId: 'llama-3.3-70b-versatile',
          persona: 'default',
          systemPrompt: '',
          contextSummary: '',
          summarizedCount: 0,
          lastActive: new Date(),
          save: mock(async () => {}),
        };
        mockChatFindById.mockResolvedValueOnce(savedChat);

        // First call: rolling summary completion (non-streaming). Second: streamed reply.
        mockGroqCreate.mockResolvedValueOnce({
          choices: [{ message: { content: 'Earlier turns covered conversation details.' } }],
        } as any);
        mockGroqCreate.mockResolvedValueOnce((async function* () {
          yield { choices: [{ delta: { content: 'Answer' } }] };
        })() as any);

        const chunks: string[] = [];
        const req: any = {
          body: { message: 'Next question', chatId: 'chat-stream-3' },
          user: { _id: 'user-1', id: 'user-1', subscriptionTier: 'free', energy: 100 },
          on: () => {},
          off: () => {},
        };
        const res: any = {
          statusCode: 200,
          headersSent: false,
          writableEnded: false,
          setHeader: () => {},
          flushHeaders() { this.headersSent = true; },
          write(data: string) { chunks.push(data); },
          end() { this.writableEnded = true; },
          status(code: number) { this.statusCode = code; return this; },
          json(payload: any) { this.body = payload; return this; },
        };

        await streamMessage(req, res);

        expect(mockGroqCreate.mock.calls.length).toBe(2);
        const summaryCall = (mockGroqCreate.mock.calls[0] as any)[0];
        const streamCall = (mockGroqCreate.mock.calls[1] as any)[0];
        expect(summaryCall.model).toBe('llama-3.1-8b-instant');
        expect(summaryCall.stream).toBeUndefined();
        expect(streamCall.stream).toBe(true);
        expect(streamCall.messages[0].role).toBe('system');
        expect(streamCall.messages[0].content).toContain('Earlier turns covered conversation details.');
        expect(savedChat.contextSummary).toBe('Earlier turns covered conversation details.');
        expect(savedChat.summarizedCount).toBeGreaterThan(0);
        expect(savedChat.messages[savedChat.messages.length - 1].content).toBe('Answer');
        expect(chunks.some((c) => c.includes('"type":"done"'))).toBe(true);
      } finally {
        if (previousBudget === undefined) delete process.env.CONTEXT_TOKEN_BUDGET;
        else process.env.CONTEXT_TOKEN_BUDGET = previousBudget;
      }
    });
  });

  describe('getChatById', () => {
    it('checks user-scoped cache key and rejects non-owner on cache miss', async () => {
      mockGetCache.mockResolvedValueOnce(null);
      mockChatFindById.mockResolvedValueOnce({
        _id: 'chat-99',
        user: { toString: () => 'other-user' },
      });

      const req: any = {
        params: { id: 'chat-99' },
        user: { id: 'user-1' },
      };
      const res = createMockRes();

      await getChatById(req, res);

      expect(mockGetCache).toHaveBeenCalledWith('chat:user-1:chat-99');
      expect(res.statusCode).toBe(404);
      expect(mockSetCache).not.toHaveBeenCalled();
    });
  });

  describe('getChatOptions', () => {
    it('returns models, personas and defaults', async () => {
      const req: any = {};
      const res = createMockRes();

      await getChatOptions(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.models.length).toBeGreaterThan(0);
      expect(res.body.data.personas.some((p: any) => p.id === 'custom')).toBe(true);
      expect(res.body.data.defaultModel).toBe('llama-3.3-70b-versatile');
    });
  });

  describe('updateChatSettings', () => {
    it('updates and persists model and persona settings', async () => {
      const chat: any = {
        _id: 'chat-7',
        user: { toString: () => 'user-1' },
        modelId: 'llama-3.3-70b-versatile',
        persona: 'default',
        systemPrompt: '',
        save: mock(async () => {}),
      };
      mockChatFindById.mockResolvedValueOnce(chat);

      const req: any = {
        params: { id: 'chat-7' },
        body: { model: 'llama-3.1-8b-instant', persona: 'custom', systemPrompt: 'Answer with haikus.' },
        user: { _id: 'user-1', id: 'user-1' },
      };
      const res = createMockRes();

      await updateChatSettings(req, res);

      expect(res.statusCode).toBe(200);
      expect(chat.modelId).toBe('llama-3.1-8b-instant');
      expect(chat.persona).toBe('custom');
      expect(chat.systemPrompt).toBe('Answer with haikus.');
      expect(chat.save).toHaveBeenCalled();
      expect(mockClearPattern).toHaveBeenCalledWith('chats:user-1:*');
      expect(mockDelCache).toHaveBeenCalledWith('chat:user-1:chat-7');
    });
  });

  describe('saveImageMessage', () => {
    it('creates a new chat when no chatId is provided', async () => {
      const createdChat: any = {
        _id: 'chat-img-1',
        user: { toString: () => 'user-1' },
        title: '',
        messages: [] as any[],
        lastActive: new Date(),
        save: mock(async () => {}),
      };
      mockChatCreate.mockResolvedValueOnce(createdChat);

      const req: any = {
        body: { prompt: 'A misty mountain lake', imageUrl: 'https://res.cloudinary.com/demo/image.png' },
        user: { _id: 'user-1', id: 'user-1' },
      };
      const res = createMockRes();

      await saveImageMessage(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data._id).toBe('chat-img-1');
      expect(mockChatCreate).toHaveBeenCalledWith(
        expect.objectContaining({ user: 'user-1', title: 'A misty mountain lake', messages: [] })
      );
      expect(createdChat.messages.length).toBe(2);
      expect(createdChat.messages[1]).toEqual(
        expect.objectContaining({ type: 'image', imageUrl: 'https://res.cloudinary.com/demo/image.png' })
      );
      expect(mockClearPattern).toHaveBeenCalledWith('chats:user-1:*');
      expect(mockDelCache).toHaveBeenCalledWith('chat:user-1:chat-img-1');
    });

    it('rejects missing prompt or imageUrl with 400', async () => {
      const req: any = {
        body: { prompt: 'Only prompt' },
        user: { _id: 'user-1', id: 'user-1' },
      };
      const res = createMockRes();

      await saveImageMessage(req, res);

      expect(res.statusCode).toBe(400);
      expect(mockChatCreate).not.toHaveBeenCalled();
    });

    it('rejects another user chat with 404', async () => {
      mockChatFindById.mockResolvedValueOnce({
        _id: 'chat-99',
        user: { toString: () => 'other-user' },
        messages: [],
      });

      const req: any = {
        body: { prompt: 'Cat', imageUrl: 'https://example.com/cat.png', chatId: 'chat-99' },
        user: { _id: 'user-1', id: 'user-1' },
      };
      const res = createMockRes();

      await saveImageMessage(req, res);

      expect(res.statusCode).toBe(404);
      expect(mockClearPattern).not.toHaveBeenCalled();
    });
  });
});

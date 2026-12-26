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

beforeAll(async () => {
  ({ sendMessage, streamMessage, getChatById } = await import('../controllers/chatController'));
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
});

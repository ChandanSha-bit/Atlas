import { describe, it, expect, mock, beforeEach } from 'bun:test';

const mockSort = mock(async (): Promise<any[]> => []);
const mockFind = mock((..._args: any[]) => ({ sort: mockSort }));

mock.module('../models/Chat', () => ({
  default: {
    find: mockFind,
  },
}));

mock.module('../services/images', () => ({
  generateImageForUser: mock(async () => ({ imageUrl: '', energy: 100 })),
  getImageAccessError: mock(() => null),
  getImageClient: mock(() => ({})),
  IMAGE_NOT_CONFIGURED_MESSAGE: 'not configured',
  ImageGenerationError: class ImageGenerationError extends Error {
    statusCode = 400;
  },
}));

mock.module('../services/jobs', () => ({
  getJobStatus: mock(async () => null),
  isQueueEnabled: mock(() => false),
  queueImageGenerate: mock(async () => null),
}));

const { getImageHistory } = await import('../controllers/imageController');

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

describe('imageController', () => {
  beforeEach(() => {
    mockFind.mockClear();
    mockSort.mockClear();
    mockSort.mockResolvedValue([]);
  });

  describe('getImageHistory', () => {
    it('loads all messages so every generated image in a chat is returned', async () => {
      const firstTimestamp = new Date('2026-01-01T10:00:00Z');
      const secondTimestamp = new Date('2026-01-01T10:05:00Z');

      mockSort.mockResolvedValue([
        {
          _id: 'chat-1',
          title: 'Pet sketches',
          lastActive: secondTimestamp,
          messages: [
            { _id: 'm1', role: 'user', content: 'Draw a cat', type: 'text' },
            {
              _id: 'm2',
              role: 'assistant',
              content: 'Generated image',
              type: 'image',
              imageUrl: 'https://example.com/cat.png',
              timestamp: firstTimestamp,
            },
            { _id: 'm3', role: 'user', content: 'Draw a dog', type: 'text' },
            {
              _id: 'm4',
              role: 'assistant',
              content: 'Generated image',
              type: 'image',
              imageUrl: 'https://example.com/dog.png',
              timestamp: secondTimestamp,
            },
          ],
        },
      ]);

      const req: any = { user: { id: 'user-1' } };
      const res = createMockRes();

      await getImageHistory(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.count).toBe(2);
      expect(res.body.data.map((image: any) => image.imageUrl)).toEqual([
        'https://example.com/dog.png',
        'https://example.com/cat.png',
      ]);
      expect(mockFind).toHaveBeenCalledWith(
        { user: 'user-1', 'messages.type': 'image' },
        { title: 1, messages: 1, lastActive: 1 }
      );
    });
  });
});

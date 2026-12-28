import { describe, it, expect, mock, beforeEach, beforeAll } from 'bun:test';

process.env.DISABLE_QUEUES = 'true';

const USER_ID = '507f1f77bcf86cd799439011';
const CHAT_ID = '507f1f77bcf86cd799439012';
const DOC_ID = '507f1f77bcf86cd799439013';
const DOC_ID_2 = '507f1f77bcf86cd799439014';

let documentsToReturn: any[] = [];
let chunksToReturn: any[] = [];
let lastDocumentFilter: any = null;

const mockDocumentCreate = mock(async (data: any) => ({ _id: DOC_ID, ...data }));
const mockDocumentFindOne = mock(async (_filter: any): Promise<any> => null);
const mockDocumentDeleteOne = mock(async (_filter: any) => ({ deletedCount: 1 }));
const mockDocumentFindByIdAndDelete = mock(async (_id: any) => null);
const mockDocumentFind = mock((filter: any) => {
  lastDocumentFilter = filter;
  return {
    sort: async () => documentsToReturn,
    then: (resolve: any, reject: any) => Promise.resolve(documentsToReturn).then(resolve, reject),
  };
});

const mockChunkInsertMany = mock(async (_docs: any[]) => []);
const mockChunkDeleteMany = mock(async (_filter: any) => ({ deletedCount: 1 }));
const mockChunkFind = mock(async (_filter: any) => chunksToReturn);

const mockChatFindById = mock(async (_id: any): Promise<any> => null);

mock.module('../models/Document', () => ({
  default: {
    create: mockDocumentCreate,
    find: mockDocumentFind,
    findOne: mockDocumentFindOne,
    deleteOne: mockDocumentDeleteOne,
    findByIdAndDelete: mockDocumentFindByIdAndDelete,
  },
}));

mock.module('../models/DocumentChunk', () => ({
  default: {
    insertMany: mockChunkInsertMany,
    deleteMany: mockChunkDeleteMany,
    find: mockChunkFind,
  },
}));

mock.module('../models/Chat', () => ({
  default: {
    findById: mockChatFindById,
  },
}));

mock.module('../utils/logger', () => ({
  default: {
    info: () => {},
    warn: () => {},
    error: () => {},
  },
}));

let uploadDocument: typeof import('../controllers/documentController').uploadDocument;
let listDocuments: typeof import('../controllers/documentController').listDocuments;
let deleteDocument: typeof import('../controllers/documentController').deleteDocument;
let retrieveRelevantChunks: typeof import('../services/rag').retrieveRelevantChunks;
let localEmbedding: typeof import('../services/rag').localEmbedding;
let LOCAL_EMBEDDING_MODEL: typeof import('../services/rag').LOCAL_EMBEDDING_MODEL;
let EMBEDDING_DIMENSIONS: typeof import('../services/rag').EMBEDDING_DIMENSIONS;

beforeAll(async () => {
  ({ uploadDocument, listDocuments, deleteDocument } = await import('../controllers/documentController'));
  ({ retrieveRelevantChunks, localEmbedding, LOCAL_EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } = await import('../services/rag'));
});

function createMockRes() {
  return {
    statusCode: 200,
    body: null as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
  };
}

describe('documentController', () => {
  beforeEach(() => {
    mockDocumentCreate.mockClear();
    mockDocumentCreate.mockImplementation(async (data: any) => ({ _id: DOC_ID, ...data }));
    mockDocumentFindOne.mockClear();
    mockDocumentFindOne.mockResolvedValue(null);
    mockDocumentDeleteOne.mockClear();
    mockDocumentFindByIdAndDelete.mockClear();
    mockDocumentFind.mockClear();
    mockChunkInsertMany.mockClear();
    mockChunkDeleteMany.mockClear();
    mockChunkFind.mockClear();
    mockChatFindById.mockClear();
    mockChatFindById.mockResolvedValue(null);
    documentsToReturn = [];
    chunksToReturn = [];
    lastDocumentFilter = null;
  });

  describe('uploadDocument', () => {
    it('indexes an uploaded markdown file into ready document + embedded chunks', async () => {
      const previousPreference = process.env.EMBEDDING_PROVIDER;
      const previousKey = process.env.OPENAI_API_KEY;
      process.env.EMBEDDING_PROVIDER = 'local';
      delete process.env.OPENAI_API_KEY;
      try {
        const req: any = {
          file: {
            originalname: 'notes.md',
            mimetype: 'text/markdown',
            buffer: Buffer.from('# Notes\n\nRefunds are available within 30 days of purchase.'),
          },
          body: {},
          user: { _id: USER_ID, id: USER_ID },
        };
        const res = createMockRes();

        await uploadDocument(req, res);

        expect(res.statusCode).toBe(201);
        expect(res.body.success).toBe(true);
        expect(mockDocumentCreate).toHaveBeenCalledWith(
          expect.objectContaining({
            user: USER_ID,
            chatId: null,
            filename: 'notes.md',
            kind: 'markdown',
            status: 'ready',
            embeddingProvider: 'local',
            embeddingModel: LOCAL_EMBEDDING_MODEL,
          })
        );
        expect(mockChunkInsertMany).toHaveBeenCalledTimes(1);
        const inserted = (mockChunkInsertMany.mock.calls[0] as any)[0] as any[];
        expect(inserted.length).toBeGreaterThan(0);
        expect(inserted[0].document).toBe(DOC_ID);
        expect(inserted[0].content).toContain('Refunds are available');
        expect(inserted[0].embedding.length).toBe(EMBEDDING_DIMENSIONS);
        expect(res.body.data._id).toBe(DOC_ID);
      } finally {
        if (previousPreference === undefined) delete process.env.EMBEDDING_PROVIDER;
        else process.env.EMBEDDING_PROVIDER = previousPreference;
        if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = previousKey;
      }
    });

    it('attaches the document to an owned chat', async () => {
      mockChatFindById.mockResolvedValueOnce({
        _id: CHAT_ID,
        user: { toString: () => USER_ID },
      });

      const req: any = {
        file: {
          originalname: 'readme.txt',
          mimetype: 'text/plain',
          buffer: Buffer.from('Project setup instructions and deployment notes.'),
        },
        body: { chatId: CHAT_ID },
        user: { _id: USER_ID, id: USER_ID },
      };
      const res = createMockRes();

      await uploadDocument(req, res);

      expect(res.statusCode).toBe(201);
      expect(mockChatFindById).toHaveBeenCalledWith(CHAT_ID);
      expect(mockDocumentCreate).toHaveBeenCalledWith(
        expect.objectContaining({ chatId: CHAT_ID, kind: 'text' })
      );
    });

    it('rejects uploading to another user chat with 404', async () => {
      mockChatFindById.mockResolvedValueOnce({
        _id: CHAT_ID,
        user: { toString: () => 'another-user' },
      });

      const req: any = {
        file: {
          originalname: 'notes.txt',
          mimetype: 'text/plain',
          buffer: Buffer.from('Some content'),
        },
        body: { chatId: CHAT_ID },
        user: { _id: USER_ID, id: USER_ID },
      };
      const res = createMockRes();

      await uploadDocument(req, res);

      expect(res.statusCode).toBe(404);
      expect(mockDocumentCreate).not.toHaveBeenCalled();
      expect(mockChunkInsertMany).not.toHaveBeenCalled();
    });

    it('rejects missing files and unsupported extensions with 400', async () => {
      const missingReq: any = { body: {}, user: { _id: USER_ID, id: USER_ID } };
      const missingRes = createMockRes();
      await uploadDocument(missingReq, missingRes);
      expect(missingRes.statusCode).toBe(400);

      const req: any = {
        file: {
          originalname: 'malware.exe',
          mimetype: 'application/octet-stream',
          buffer: Buffer.from('MZ...'),
        },
        body: {},
        user: { _id: USER_ID, id: USER_ID },
      };
      const res = createMockRes();
      await uploadDocument(req, res);

      expect(res.statusCode).toBe(400);
      expect(res.body.message).toContain('Unsupported file type');
      expect(mockDocumentCreate).not.toHaveBeenCalled();
    });

    it('cleans up chunks if inserting them fails', async () => {
      mockChatFindById.mockResolvedValueOnce(null);
      mockChunkInsertMany.mockRejectedValueOnce(new Error('insert failed'));

      const req: any = {
        file: {
          originalname: 'notes.txt',
          mimetype: 'text/plain',
          buffer: Buffer.from('A short document that should fail to index.'),
        },
        body: {},
        user: { _id: USER_ID, id: USER_ID },
      };
      const res = createMockRes();

      await uploadDocument(req, res);

      expect(res.statusCode).toBe(500);
      expect(mockChunkDeleteMany).toHaveBeenCalledWith({ document: DOC_ID });
      expect(mockDocumentFindByIdAndDelete).toHaveBeenCalledWith(DOC_ID);
    });
  });

  describe('listDocuments', () => {
    it('lists only library documents for a new chat', async () => {
      documentsToReturn = [{ _id: DOC_ID, filename: 'notes.md', chatId: null }];
      const req: any = { query: {}, user: { _id: USER_ID, id: USER_ID } };
      const res = createMockRes();

      await listDocuments(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.body.count).toBe(1);
      expect(lastDocumentFilter).toEqual({ user: USER_ID, chatId: null });
    });

    it('lists attached and library documents for an existing chat', async () => {
      const req: any = { query: { chatId: CHAT_ID }, user: { _id: USER_ID, id: USER_ID } };
      const res = createMockRes();

      await listDocuments(req, res);

      expect(res.statusCode).toBe(200);
      expect(lastDocumentFilter).toEqual({
        user: USER_ID,
        $or: [{ chatId: CHAT_ID }, { chatId: null }],
      });
    });

    it('rejects invalid chat ids', async () => {
      const req: any = { query: { chatId: 'not-an-id' }, user: { _id: USER_ID, id: USER_ID } };
      const res = createMockRes();

      await listDocuments(req, res);

      expect(res.statusCode).toBe(400);
      expect(mockDocumentFind).not.toHaveBeenCalled();
    });
  });

  describe('deleteDocument', () => {
    it('rejects deleting another user document', async () => {
      mockDocumentFindOne.mockResolvedValueOnce(null);
      const req: any = { params: { id: DOC_ID }, user: { _id: USER_ID, id: USER_ID } };
      const res = createMockRes();

      await deleteDocument(req, res);

      expect(res.statusCode).toBe(404);
      expect(mockDocumentDeleteOne).not.toHaveBeenCalled();
      expect(mockChunkDeleteMany).not.toHaveBeenCalled();
    });

    it('deletes the document and its chunks', async () => {
      mockDocumentFindOne.mockResolvedValueOnce({ _id: DOC_ID, user: USER_ID });
      const req: any = { params: { id: DOC_ID }, user: { _id: USER_ID, id: USER_ID } };
      const res = createMockRes();

      await deleteDocument(req, res);

      expect(res.statusCode).toBe(200);
      expect(mockDocumentFindOne).toHaveBeenCalledWith({ _id: DOC_ID, user: USER_ID });
      expect(mockDocumentDeleteOne).toHaveBeenCalledWith({ _id: DOC_ID, user: USER_ID });
      expect(mockChunkDeleteMany).toHaveBeenCalledWith({ document: DOC_ID, user: USER_ID });
    });

    it('returns 404 for malformed document ids', async () => {
      const req: any = { params: { id: 'bad-id' }, user: { _id: USER_ID, id: USER_ID } };
      const res = createMockRes();

      await deleteDocument(req, res);

      expect(res.statusCode).toBe(404);
      expect(mockDocumentFindOne).not.toHaveBeenCalled();
    });
  });

  describe('retrieveRelevantChunks', () => {
    it('retrieves chat-scoped chunks using local embeddings', async () => {
      const content = 'Refunds are available within 30 days of purchase with a valid receipt.';
      documentsToReturn = [
        {
          _id: DOC_ID_2,
          title: 'handbook.pdf',
          filename: 'handbook.pdf',
          embeddingProvider: 'local',
          embeddingModel: LOCAL_EMBEDDING_MODEL,
        },
      ];
      chunksToReturn = [
        {
          document: DOC_ID_2,
          index: 0,
          content,
          tokens: 15,
          embedding: localEmbedding(content),
        },
      ];

      const result = await retrieveRelevantChunks({
        userId: USER_ID,
        chatId: CHAT_ID,
        query: 'How long do refunds take?',
      });

      expect(lastDocumentFilter).toEqual({
        user: USER_ID,
        status: 'ready',
        $or: [{ chatId: CHAT_ID }, { chatId: null }],
      });
      expect(mockChunkFind).toHaveBeenCalledWith({
        user: USER_ID,
        document: { $in: [DOC_ID_2] },
      });
      expect(result.chunks.length).toBeGreaterThan(0);
      expect(result.sources[0]).toEqual(
        expect.objectContaining({
          documentId: DOC_ID_2,
          title: 'handbook.pdf',
          chunkIndex: 0,
        })
      );
      expect(result.prompt).toContain('[1] handbook.pdf');
      expect(result.prompt).toContain('Refunds are available');
    });
  });
});

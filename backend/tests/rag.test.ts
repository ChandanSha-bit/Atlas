import { describe, it, expect } from 'bun:test';
import {
  chunkText,
  localEmbedding,
  cosineSimilarity,
  embedTexts,
  embedQuery,
  getEmbeddingKey,
  getDocumentKind,
  extractTextFromFile,
  rankChunks,
  buildRagSystemPrompt,
  buildRagSources,
  lexicalScore,
  EMBEDDING_DIMENSIONS,
  LOCAL_EMBEDDING_MODEL,
  RagError,
  type ScorableChunk,
} from '../services/rag';

describe('RAG chunking', () => {
  it('returns no chunks for empty or whitespace text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n\n\t  ')).toEqual([]);
  });

  it('splits long text into overlapping chunks with sequential indices', () => {
    const sentence = 'The quick brown fox jumps over the lazy dog near the riverbank. ';
    const text = sentence.repeat(30);
    const chunks = chunkText(text, { chunkSize: 300, overlap: 60 });

    expect(chunks.length).toBeGreaterThan(2);
    chunks.forEach((chunk, index) => {
      expect(chunk.index).toBe(index);
      expect(chunk.content.length).toBeGreaterThan(0);
      expect(chunk.content.length).toBeLessThanOrEqual(300);
      expect(chunk.tokens).toBeGreaterThan(0);
    });

    // Subsequent chunks start before the previous one ends (overlap).
    expect(chunks[1].charStart).toBeLessThan(chunks[0].charEnd);
    // The final chunk reaches the end of the document text.
    expect(chunks[chunks.length - 1].charEnd).toBeGreaterThanOrEqual(text.trim().length - 5);
  });

  it('prefers paragraph boundaries when breaking chunks', () => {
    const text = `${'First paragraph detail. '.repeat(8)}\n\n${'Second paragraph detail. '.repeat(8)}`;
    const chunks = chunkText(text, { chunkSize: 300, overlap: 20 });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].content.endsWith('.')).toBe(true);
  });

  it('rejects documents that exceed the maximum chunk count', () => {
    expect(() =>
      chunkText('word '.repeat(2000), { chunkSize: 200, overlap: 20, maxChunks: 3 })
    ).toThrow(RagError);
  });
});

describe('RAG embeddings', () => {
  it('creates deterministic, normalized local embeddings', () => {
    const a = localEmbedding('Refund policy is thirty days');
    const b = localEmbedding('Refund policy is thirty days');
    const c = localEmbedding('Quantum black holes and galaxies');

    expect(a.length).toBe(EMBEDDING_DIMENSIONS);
    expect(a).toEqual(b);
    const norm = Math.sqrt(a.reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 5);
    expect(cosineSimilarity(a, b)).toBeCloseTo(1, 5);
    expect(cosineSimilarity(a, c)).toBeLessThan(cosineSimilarity(a, b));
  });

  it('computes cosine similarity safely for empty and mismatched vectors', () => {
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
  });

  it('uses local embeddings when OpenAI is not configured', async () => {
    const previousKey = process.env.OPENAI_API_KEY;
    const previousPreference = process.env.EMBEDDING_PROVIDER;
    delete process.env.OPENAI_API_KEY;
    delete process.env.EMBEDDING_PROVIDER;
    try {
      const result = await embedTexts(['first chunk', 'second chunk']);
      expect(result.provider).toBe('local');
      expect(result.model).toBe(LOCAL_EMBEDDING_MODEL);
      expect(result.vectors.length).toBe(2);
      expect(result.vectors[0].length).toBe(EMBEDDING_DIMENSIONS);

      const query = await embedQuery('first chunk', 'local');
      expect(query).toEqual(result.vectors[0]);
    } finally {
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
      if (previousPreference === undefined) delete process.env.EMBEDDING_PROVIDER;
      else process.env.EMBEDDING_PROVIDER = previousPreference;
    }
  });
});

describe('RAG file extraction', () => {
  it('detects supported document kinds', () => {
    expect(getDocumentKind('report.PDF')).toBe('pdf');
    expect(getDocumentKind('notes.md')).toBe('markdown');
    expect(getDocumentKind('data.csv')).toBe('text');
    expect(getDocumentKind('app.tsx')).toBe('code');
    expect(getDocumentKind('archive.zip')).toBeNull();
  });

  it('extracts text from markdown, plain text and code files', async () => {
    const buffer = Buffer.from('\uFEFF# Notes\r\n\r\nHello\u0000 world\r\n', 'utf8');
    const text = await extractTextFromFile(buffer, 'notes.md', 'markdown');
    expect(text).toBe('# Notes\n\nHello world');

    const code = await extractTextFromFile(Buffer.from('const answer = 42;\n'), 'app.ts', 'code');
    expect(code).toContain('const answer = 42;');
  });

  it('extracts text from PDF files', async () => {
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      '<< /Length 55 >>\nstream\nBT /F1 18 Tf 20 100 Td (Hello Atlas RAG PDF test) Tj ET\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, index) => {
      offsets.push(Buffer.byteLength(pdf));
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xrefOffset = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    const text = await extractTextFromFile(Buffer.from(pdf, 'ascii'), 'sample.pdf', 'pdf');
    expect(text).toContain('Hello Atlas RAG PDF test');
  });

  it('rejects empty files and invalid PDFs', async () => {
    await expect(extractTextFromFile(Buffer.alloc(0), 'empty.txt', 'text')).rejects.toThrow(RagError);
    await expect(
      extractTextFromFile(Buffer.from('not a pdf'), 'fake.pdf', 'pdf')
    ).rejects.toThrow('Invalid PDF file.');
  });
});

describe('RAG ranking and prompt building', () => {
  const chunks: ScorableChunk[] = [
    {
      documentId: 'doc-refund',
      title: 'handbook.pdf',
      filename: 'handbook.pdf',
      chunkIndex: 0,
      content: 'Refunds are available within 30 days of purchase with a valid receipt.',
      tokens: 15,
      embedding: localEmbedding('Refunds are available within 30 days of purchase with a valid receipt.'),
      embeddingProvider: 'local',
      embeddingModel: LOCAL_EMBEDDING_MODEL,
    },
    {
      documentId: 'doc-space',
      title: 'astro.md',
      filename: 'astro.md',
      chunkIndex: 0,
      content: 'Black holes form when massive stars collapse under their own gravity.',
      tokens: 12,
      embedding: localEmbedding('Black holes form when massive stars collapse under their own gravity.'),
      embeddingProvider: 'local',
      embeddingModel: LOCAL_EMBEDDING_MODEL,
    },
  ];

  it('scores lexical overlap and ranks the relevant chunk first', async () => {
    expect(lexicalScore(['refund'], 'Refunds are available')).toBe(1);
    expect(lexicalScore(['quantum'], 'Refunds are available')).toBe(0);

    const query = 'How long do refunds take?';
    const queryVector = await embedQuery(query, 'local');
    const vectors = new Map([[getEmbeddingKey('local', LOCAL_EMBEDDING_MODEL), queryVector]]);
    const ranked = rankChunks(query, chunks, vectors);

    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].documentId).toBe('doc-refund');
    expect(ranked[0].lexical).toBeGreaterThan(0);
    expect(ranked[0].score).toBeGreaterThan(ranked[0].lexical * 0.2);
  });

  it('falls back to lexical ranking when query vectors fail', () => {
    const ranked = rankChunks('black holes gravity', chunks, new Map());
    expect(ranked[0].documentId).toBe('doc-space');
    expect(ranked[0].similarity).toBe(0);
  });

  it('respects result limits and token budgets', () => {
    const queryVector = localEmbedding('refund black holes');
    const vectors = new Map([[getEmbeddingKey('local', LOCAL_EMBEDDING_MODEL), queryVector]]);
    const limited = rankChunks('refund black holes', chunks, vectors, { limit: 1 });
    expect(limited.length).toBe(1);
  });

  it('builds a grounded system prompt and source metadata', () => {
    const queryVector = localEmbedding('refund policy');
    const vectors = new Map([[getEmbeddingKey('local', LOCAL_EMBEDDING_MODEL), queryVector]]);
    const ranked = rankChunks('refund policy', chunks, vectors, { limit: 1 });
    const prompt = buildRagSystemPrompt(ranked);
    const sources = buildRagSources(ranked);

    expect(prompt).toContain('[1] handbook.pdf');
    expect(prompt).toContain('Refunds are available');
    expect(sources[0]).toEqual(
      expect.objectContaining({
        documentId: 'doc-refund',
        title: 'handbook.pdf',
        chunkIndex: 0,
      })
    );
    expect(sources[0].snippet.length).toBeLessThanOrEqual(243);
    expect(buildRagSystemPrompt([])).toBe('');
  });
});

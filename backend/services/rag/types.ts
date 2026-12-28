import type { DocumentKind, EmbeddingProvider } from '../../models/Document';

export type { DocumentKind, EmbeddingProvider };

export class RagError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'RagError';
    this.statusCode = statusCode;
  }
}

export interface TextChunk {
  index: number;
  content: string;
  charStart: number;
  charEnd: number;
  tokens: number;
}

export interface EmbeddingResult {
  vectors: number[][];
  provider: EmbeddingProvider;
  model: string;
}

export interface RagSource {
  documentId: string;
  title: string;
  filename: string;
  chunkIndex: number;
  snippet: string;
  score: number;
}

export interface RetrievedChunk {
  documentId: string;
  title: string;
  filename: string;
  chunkIndex: number;
  content: string;
  tokens: number;
  score: number;
  similarity: number;
  lexical: number;
}

export interface RagContext {
  chunks: RetrievedChunk[];
  sources: RagSource[];
  prompt: string;
}

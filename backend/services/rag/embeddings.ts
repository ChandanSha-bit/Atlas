import OpenAI from 'openai';
import logger from '../../utils/logger';
import type { EmbeddingProvider } from '../../models/Document';
import type { EmbeddingResult } from './types';
import { isEnvConfigured } from '../../utils/env';

export const EMBEDDING_DIMENSIONS = 512;
export const LOCAL_EMBEDDING_MODEL = 'local-hash-v1';
export const DEFAULT_OPENAI_EMBEDDING_MODEL = 'text-embedding-3-small';

const OPENAI_BATCH_SIZE = 64;

let openaiClient: OpenAI | null = null;

const getOpenAI = (): OpenAI => {
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openaiClient;
};

export const getOpenAIEmbeddingModel = (): string =>
  process.env.EMBEDDING_MODEL || DEFAULT_OPENAI_EMBEDDING_MODEL;

export const getEmbeddingPreference = (): EmbeddingProvider => {
  const preference = (process.env.EMBEDDING_PROVIDER || 'auto').toLowerCase();
  if (preference === 'local') return 'local';
  return isEnvConfigured('OPENAI_API_KEY') ? 'openai' : 'local';
};

export const getDefaultEmbeddingModel = (provider: EmbeddingProvider): string =>
  provider === 'openai' ? getOpenAIEmbeddingModel() : LOCAL_EMBEDDING_MODEL;

export const getEmbeddingKey = (provider: EmbeddingProvider, model?: string | null): string =>
  `${provider}:${model || getDefaultEmbeddingModel(provider)}`;

export const tokenizeText = (text: string): string[] =>
  (text || '').toLowerCase().match(/[a-z0-9_]+/g) || [];

/** Lightweight stemming so "refund" and "refunds" share vectors and lexical matches. */
export const stemToken = (token: string): string => {
  if (token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  for (const suffix of ['ingly', 'edly', 'ing', 'ed', 'es', 's', 'ly']) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return token.slice(0, -suffix.length);
    }
  }
  return token;
};

const hashToken = (value: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

export const normalizeVector = (vector: number[]): number[] => {
  let normSq = 0;
  for (const value of vector) normSq += value * value;
  if (normSq === 0) return vector;
  const norm = Math.sqrt(normSq);
  return vector.map((value) => value / norm);
};

/**
 * Deterministic local embedding fallback: hashed unigrams + bigrams (no API key needed).
 */
export const localEmbedding = (text: string): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const words = tokenizeText(text);
  const terms: string[] = [];

  let previousStem = '';
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const stem = stemToken(word);
    if (stem.length > 1) terms.push(stem);
    if (previousStem.length > 0) terms.push(`${previousStem}_${stem}`);
    previousStem = stem;
  }

  for (const term of terms) {
    const hash = hashToken(term);
    const index = hash % EMBEDDING_DIMENSIONS;
    const sign = hashToken(`sign:${term}`) % 2 === 0 ? 1 : -1;
    vector[index] += sign;
  }

  return normalizeVector(vector);
};

export const cosineSimilarity = (a: number[], b: number[]): number => {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

const embedWithOpenAI = async (texts: string[], model: string): Promise<number[][]> => {
  const client = getOpenAI();
  const vectors: number[][] = [];
  const supportsDimensions = /^text-embedding-3/i.test(model);

  for (let start = 0; start < texts.length; start += OPENAI_BATCH_SIZE) {
    const batch = texts.slice(start, start + OPENAI_BATCH_SIZE);
    const response = await client.embeddings.create({
      model,
      input: batch,
      ...(supportsDimensions ? { dimensions: EMBEDDING_DIMENSIONS } : {}),
    });
    const data = [...response.data].sort((a, b) => a.index - b.index);
    if (data.length !== batch.length) {
      throw new Error('Embedding provider returned an unexpected number of vectors.');
    }
    for (const item of data) {
      vectors.push(item.embedding as number[]);
    }
  }

  return vectors;
};

export const embedTexts = async (texts: string[]): Promise<EmbeddingResult> => {
  if (texts.length === 0) {
    return { vectors: [], provider: 'local', model: LOCAL_EMBEDDING_MODEL };
  }

  const preference = getEmbeddingPreference();
  if (preference === 'openai') {
    const model = getOpenAIEmbeddingModel();
    try {
      const vectors = await embedWithOpenAI(texts, model);
      return { vectors, provider: 'openai', model };
    } catch (error: any) {
      logger.warn(`OpenAI embeddings failed, falling back to local embeddings: ${error?.message || error}`);
    }
  }

  return {
    vectors: texts.map((text) => localEmbedding(text)),
    provider: 'local',
    model: LOCAL_EMBEDDING_MODEL,
  };
};

export const embedQuery = async (
  text: string,
  provider: EmbeddingProvider,
  model?: string | null
): Promise<number[]> => {
  if (provider === 'openai') {
    const embeddingModel = model || getOpenAIEmbeddingModel();
    const [vector] = await embedWithOpenAI([text], embeddingModel);
    return vector;
  }
  return localEmbedding(text);
};

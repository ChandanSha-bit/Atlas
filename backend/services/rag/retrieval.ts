import DocumentModel, { EmbeddingProvider } from '../../models/Document';
import DocumentChunk from '../../models/DocumentChunk';
import logger from '../../utils/logger';
import { estimateTokens } from '../ai/context';
import { cosineSimilarity, embedQuery, getEmbeddingKey, stemToken, tokenizeText } from './embeddings';
import { RagContext, RagSource, RetrievedChunk } from './types';

export const DEFAULT_RAG_TOP_K = 5;
export const DEFAULT_RAG_MAX_CONTEXT_TOKENS = 1600;
export const DEFAULT_RAG_MIN_SCORE = 0.05;
const VECTOR_WEIGHT = 0.72;
const LEXICAL_WEIGHT = 0.28;

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'has', 'have',
  'he', 'her', 'his', 'i', 'in', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or',
  'our', 'she', 'so', 'that', 'the', 'their', 'them', 'there', 'these', 'they', 'this',
  'to', 'us', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why',
  'will', 'with', 'you', 'your',
]);

export interface ScorableChunk {
  documentId: string;
  title: string;
  filename: string;
  chunkIndex: number;
  content: string;
  tokens: number;
  embedding: number[];
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
}

export interface RankOptions {
  limit?: number;
  maxTokens?: number;
  minScore?: number;
}

const toId = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : String(value);
};

const getQueryTokens = (query: string): string[] => {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of tokenizeText(query)) {
    if (raw.length <= 1 || STOP_WORDS.has(raw)) continue;
    const token = stemToken(raw);
    if (seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
};

export const lexicalScore = (queryTokens: string[], content: string): number => {
  if (queryTokens.length === 0) return 0;
  const contentTokens = new Set(tokenizeText(content).map(stemToken));
  let matches = 0;
  for (const token of queryTokens) {
    if (contentTokens.has(token)) matches++;
  }
  return matches / queryTokens.length;
};

/**
 * Pure ranking helper: blends vector similarity with lexical overlap so retrieval still
 * works when embeddings are local or a provider call fails.
 */
export const rankChunks = (
  query: string,
  chunks: ScorableChunk[],
  queryVectors: Map<string, number[]>,
  options: RankOptions = {}
): RetrievedChunk[] => {
  const limit = Math.max(1, Math.floor(options.limit ?? DEFAULT_RAG_TOP_K));
  const maxTokens = Math.max(100, Math.floor(options.maxTokens ?? DEFAULT_RAG_MAX_CONTEXT_TOKENS));
  const minScore = options.minScore ?? DEFAULT_RAG_MIN_SCORE;
  const queryTokens = getQueryTokens(query);

  const scored: RetrievedChunk[] = [];

  for (const chunk of chunks) {
    const key = getEmbeddingKey(chunk.embeddingProvider, chunk.embeddingModel);
    const queryVector = queryVectors.get(key);
    const similarity =
      queryVector && chunk.embedding?.length
        ? Math.max(0, cosineSimilarity(queryVector, chunk.embedding))
        : 0;
    const lexical = lexicalScore(queryTokens, chunk.content);
    const score = queryVector
      ? VECTOR_WEIGHT * similarity + LEXICAL_WEIGHT * lexical
      : lexical;

    if (score < minScore) continue;

    scored.push({
      documentId: chunk.documentId,
      title: chunk.title,
      filename: chunk.filename,
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      tokens: chunk.tokens || estimateTokens(chunk.content),
      score,
      similarity,
      lexical,
    });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.lexical - a.lexical ||
      b.similarity - a.similarity ||
      a.chunkIndex - b.chunkIndex
  );

  const selected: RetrievedChunk[] = [];
  let usedTokens = 0;
  for (const chunk of scored) {
    if (selected.length >= limit) break;
    if (selected.length > 0 && usedTokens + chunk.tokens > maxTokens) continue;
    selected.push(chunk);
    usedTokens += chunk.tokens;
  }

  return selected;
};

export const buildRagSystemPrompt = (chunks: RetrievedChunk[]): string => {
  if (chunks.length === 0) return '';

  const excerpts = chunks
    .map(
      (chunk, i) =>
        `[${i + 1}] ${chunk.title} (chunk ${chunk.chunkIndex + 1})\n${chunk.content}`
    )
    .join('\n\n');

  return [
    "The following excerpts were retrieved from the user's uploaded documents. Use them as primary evidence when answering the user's question.",
    'Cite supporting excerpts with bracketed numbers like [1] or [2]. If the excerpts do not contain the answer, say so clearly instead of guessing from them; you may then answer from general knowledge where appropriate.',
    '',
    excerpts,
  ].join('\n');
};

export const buildRagSources = (chunks: RetrievedChunk[]): RagSource[] =>
  chunks.map((chunk) => ({
    documentId: chunk.documentId,
    title: chunk.title,
    filename: chunk.filename,
    chunkIndex: chunk.chunkIndex,
    snippet:
      chunk.content.length > 240 ? `${chunk.content.slice(0, 237).trimEnd()}...` : chunk.content,
    score: Math.round(chunk.score * 1000) / 1000,
  }));

export interface RetrieveOptions {
  userId: string;
  chatId?: string | null;
  query: string;
  limit?: number;
  maxTokens?: number;
}

export const emptyRagContext = (): RagContext => ({ chunks: [], sources: [], prompt: '' });

/**
 * Retrieves the most relevant indexed chunks for a user's chat question.
 * Documents attached to the chat plus user-level library documents are searched.
 */
export const retrieveRelevantChunks = async ({
  userId,
  chatId,
  query,
  limit = DEFAULT_RAG_TOP_K,
  maxTokens = DEFAULT_RAG_MAX_CONTEXT_TOKENS,
}: RetrieveOptions): Promise<RagContext> => {
  const trimmedQuery = (query || '').trim();
  if (!trimmedQuery) return emptyRagContext();

  const documentFilter: Record<string, unknown> = {
    user: userId,
    status: 'ready',
  };
  if (chatId) {
    documentFilter.$or = [{ chatId }, { chatId: null }];
  } else {
    documentFilter.chatId = null;
  }

  const documents = await DocumentModel.find(documentFilter);
  if (!documents || documents.length === 0) return emptyRagContext();

  const docById = new Map<string, any>();
  for (const doc of documents as any[]) {
    docById.set(toId(doc._id), doc);
  }

  const documentIds = Array.from(docById.keys());
  const rawChunks = await DocumentChunk.find({
    user: userId,
    document: { $in: documentIds },
  });
  if (!rawChunks || rawChunks.length === 0) return emptyRagContext();

  const scorable: ScorableChunk[] = [];
  for (const raw of rawChunks as any[]) {
    const doc = docById.get(toId(raw.document));
    if (!doc) continue;
    scorable.push({
      documentId: toId(doc._id),
      title: doc.title || doc.filename || 'Document',
      filename: doc.filename || doc.title || 'document',
      chunkIndex: Number(raw.index) || 0,
      content: raw.content || '',
      tokens: Number(raw.tokens) || 0,
      embedding: Array.isArray(raw.embedding) ? raw.embedding : [],
      embeddingProvider: (doc.embeddingProvider || 'local') as EmbeddingProvider,
      embeddingModel: doc.embeddingModel || '',
    });
  }
  if (scorable.length === 0) return emptyRagContext();

  const queryVectors = new Map<string, number[]>();
  for (const doc of documents as any[]) {
    const provider = (doc.embeddingProvider || 'local') as EmbeddingProvider;
    const key = getEmbeddingKey(provider, doc.embeddingModel);
    if (queryVectors.has(key)) continue;
    try {
      const vector = await embedQuery(trimmedQuery, provider, doc.embeddingModel);
      queryVectors.set(key, vector);
    } catch (error: any) {
      logger.warn(`Query embedding failed for ${key}; using lexical retrieval only: ${error?.message || error}`);
    }
  }

  const chunks = rankChunks(trimmedQuery, scorable, queryVectors, { limit, maxTokens });
  if (chunks.length === 0) return emptyRagContext();

  return {
    chunks,
    sources: buildRagSources(chunks),
    prompt: buildRagSystemPrompt(chunks),
  };
};

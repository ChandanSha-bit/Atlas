import { estimateTokens } from '../ai/context';
import { TextChunk, RagError } from './types';

export const DEFAULT_CHUNK_SIZE = 1200;
export const DEFAULT_CHUNK_OVERLAP = 200;
export const MAX_CHUNKS_PER_DOCUMENT = 400;

export interface ChunkOptions {
  chunkSize?: number;
  overlap?: number;
  maxChunks?: number;
}

const BREAK_SEPARATORS = ['\n\n', '\n', '. ', '! ', '? ', '; ', ', ', ' '];

const findBreakPoint = (text: string, start: number, end: number): number => {
  const minBreak = start + Math.floor((end - start) * 0.55);
  if (minBreak >= end) return end;

  const window = text.slice(minBreak, end);
  for (const separator of BREAK_SEPARATORS) {
    const idx = window.lastIndexOf(separator);
    if (idx >= 0) {
      return minBreak + idx + separator.length;
    }
  }
  return end;
};

/**
 * Splits extracted text into overlapping, boundary-aware chunks.
 */
export const chunkText = (input: string, options: ChunkOptions = {}): TextChunk[] => {
  const chunkSize = Math.max(200, Math.floor(options.chunkSize ?? DEFAULT_CHUNK_SIZE));
  const overlap = Math.max(
    0,
    Math.min(chunkSize - 100, Math.floor(options.overlap ?? DEFAULT_CHUNK_OVERLAP))
  );
  const maxChunks = Math.max(1, Math.floor(options.maxChunks ?? MAX_CHUNKS_PER_DOCUMENT));

  const text = (input || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .trim();

  if (!text) return [];

  const chunks: TextChunk[] = [];
  let start = 0;

  while (start < text.length) {
    if (chunks.length >= maxChunks) {
      throw new RagError(
        `Document is too large to index (more than ${maxChunks} chunks). Try uploading a smaller file.`,
        413
      );
    }

    let end = Math.min(text.length, start + chunkSize);
    if (end < text.length) {
      end = findBreakPoint(text, start, end);
    }
    if (end <= start) {
      end = Math.min(text.length, start + chunkSize);
    }

    const content = text.slice(start, end).trim();
    if (content) {
      chunks.push({
        index: chunks.length,
        content,
        charStart: start,
        charEnd: end,
        tokens: estimateTokens(content),
      });
    }

    if (end >= text.length) break;

    const nextStart = Math.max(start + 1, end - overlap);
    start = nextStart >= end ? end : nextStart;
  }

  return chunks;
};

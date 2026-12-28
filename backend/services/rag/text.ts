import path from 'path';
import type { DocumentKind } from '../../models/Document';
import { RagError } from './types';

const EXTENSION_KINDS: Record<string, DocumentKind> = {
  // Documents
  '.pdf': 'pdf',
  // Markdown
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdx': 'markdown',
  // Plain text / data
  '.txt': 'text',
  '.csv': 'text',
  '.tsv': 'text',
  '.json': 'text',
  '.jsonl': 'text',
  '.xml': 'text',
  '.yaml': 'text',
  '.yml': 'text',
  '.log': 'text',
  '.ini': 'text',
  '.toml': 'text',
  '.html': 'text',
  '.htm': 'text',
  // Source code
  '.js': 'code',
  '.jsx': 'code',
  '.mjs': 'code',
  '.cjs': 'code',
  '.ts': 'code',
  '.tsx': 'code',
  '.py': 'code',
  '.java': 'code',
  '.c': 'code',
  '.h': 'code',
  '.cpp': 'code',
  '.hpp': 'code',
  '.cc': 'code',
  '.cs': 'code',
  '.go': 'code',
  '.rs': 'code',
  '.rb': 'code',
  '.php': 'code',
  '.swift': 'code',
  '.kt': 'code',
  '.kts': 'code',
  '.sql': 'code',
  '.sh': 'code',
  '.bash': 'code',
  '.zsh': 'code',
  '.vue': 'code',
  '.svelte': 'code',
  '.dart': 'code',
  '.lua': 'code',
  '.r': 'code',
  '.scala': 'code',
  '.css': 'code',
  '.scss': 'code',
  '.less': 'code',
  '.graphql': 'code',
  '.gql': 'code',
};

export const SUPPORTED_EXTENSIONS = Object.keys(EXTENSION_KINDS);

export const getDocumentKind = (filename: string): DocumentKind | null => {
  const ext = path.extname(filename || '').toLowerCase();
  return EXTENSION_KINDS[ext] || null;
};

export const getDefaultMimeType = (kind: DocumentKind): string => {
  if (kind === 'pdf') return 'application/pdf';
  if (kind === 'markdown') return 'text/markdown';
  if (kind === 'code') return 'text/plain';
  return 'text/plain';
};

const normalizeExtractedText = (raw: string): string =>
  raw
    .replace(/^\uFEFF/, '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();

export const extractTextFromFile = async (
  buffer: Buffer,
  filename: string,
  kind: DocumentKind = getDocumentKind(filename) || 'text'
): Promise<string> => {
  if (!buffer || buffer.length === 0) {
    throw new RagError('The uploaded file is empty.', 400);
  }

  if (kind === 'pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new RagError('Invalid PDF file.', 400);
    }
    try {
      // unpdf is ESM-only; dynamic import keeps the CommonJS backend build compatible.
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(buffer));
      const parsed = await extractText(pdf, { mergePages: true });
      const text = normalizeExtractedText(parsed.text || '');
      if (!text) {
        throw new RagError(
          'No extractable text found in this PDF. Scanned PDFs require OCR and are not supported yet.',
          422
        );
      }
      return text;
    } catch (error) {
      if (error instanceof RagError) throw error;
      throw new RagError('Could not extract text from this PDF file.', 422);
    }
  }

  // Markdown, plain text and source code are UTF-8 text files.
  const text = normalizeExtractedText(buffer.toString('utf8'));
  if (!text) {
    throw new RagError('No text content found in this file.', 422);
  }
  return text;
};

import path from 'path';
import DocumentModel, { IDocumentRecord } from '../../models/Document';
import DocumentChunk from '../../models/DocumentChunk';
import { chunkText } from './chunking';
import { embedTexts } from './embeddings';
import { extractTextFromFile, getDefaultMimeType, getDocumentKind } from './text';
import { RagError } from './types';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_EXTRACTED_CHARS = 500_000;

export interface IngestDocumentInput {
  userId: string;
  chatId?: string | null;
  filename: string;
  mimeType?: string;
  buffer: Buffer;
}

export const sanitizeFilename = (filename: string): string => {
  const base = path.basename((filename || 'document').replace(/\\/g, '/'));
  return (base || 'document').slice(0, 255);
};

/**
 * Extracts text, chunks it, generates embeddings and stores searchable chunks.
 * Runs synchronously inside the upload request; failed ingestions leave no records behind.
 */
export const ingestDocument = async ({
  userId,
  chatId,
  filename,
  mimeType,
  buffer,
}: IngestDocumentInput): Promise<IDocumentRecord> => {
  const safeFilename = sanitizeFilename(filename);
  const kind = getDocumentKind(safeFilename);
  if (!kind) {
    throw new RagError(
      'Unsupported file type. Upload a PDF, Markdown, text, CSV/JSON, or source code file.',
      400
    );
  }
  if (!buffer || buffer.length === 0) {
    throw new RagError('The uploaded file is empty.', 400);
  }
  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    throw new RagError('File is too large. Maximum size is 10 MB.', 413);
  }

  const text = await extractTextFromFile(buffer, safeFilename, kind);
  if (text.length > MAX_EXTRACTED_CHARS) {
    throw new RagError(
      'Document is too large to index (maximum 500,000 extracted characters).',
      413
    );
  }

  const chunks = chunkText(text);
  if (chunks.length === 0) {
    throw new RagError('No indexable text found in this file.', 422);
  }

  const embeddings = await embedTexts(chunks.map((chunk) => chunk.content));
  if (embeddings.vectors.length !== chunks.length) {
    throw new RagError('Failed to generate embeddings for this document.', 500);
  }

  const document = await DocumentModel.create({
    user: userId,
    chatId: chatId || null,
    filename: safeFilename,
    title: safeFilename,
    mimeType: mimeType || getDefaultMimeType(kind),
    kind,
    size: buffer.length,
    textLength: text.length,
    chunkCount: chunks.length,
    status: 'ready',
    embeddingProvider: embeddings.provider,
    embeddingModel: embeddings.model,
  });

  try {
    await DocumentChunk.insertMany(
      chunks.map((chunk, i) => ({
        user: userId,
        document: document._id,
        chatId: chatId || null,
        index: chunk.index,
        content: chunk.content,
        tokens: chunk.tokens,
        embedding: embeddings.vectors[i],
      }))
    );
  } catch (error) {
    await DocumentChunk.deleteMany({ document: document._id }).catch(() => {});
    await DocumentModel.findByIdAndDelete(document._id).catch(() => {});
    throw error;
  }

  return document;
};

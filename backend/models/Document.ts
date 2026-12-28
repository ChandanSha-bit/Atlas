import mongoose, { Schema, Document as MongooseDocument } from 'mongoose';

export type DocumentKind = 'pdf' | 'markdown' | 'text' | 'code';
export type EmbeddingProvider = 'openai' | 'local';
export type DocumentStatus = 'processing' | 'ready' | 'failed';

export interface IDocumentRecord extends MongooseDocument {
  user: mongoose.Types.ObjectId;
  chatId?: mongoose.Types.ObjectId | null;
  filename: string;
  title: string;
  mimeType: string;
  kind: DocumentKind;
  size: number;
  textLength: number;
  chunkCount: number;
  status: DocumentStatus;
  error?: string;
  embeddingProvider: EmbeddingProvider;
  embeddingModel: string;
  createdAt: Date;
  updatedAt: Date;
}

const DocumentSchema = new Schema<IDocumentRecord>(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    chatId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Chat',
      default: null,
      index: true,
    },
    filename: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    mimeType: {
      type: String,
      default: 'application/octet-stream',
    },
    kind: {
      type: String,
      enum: ['pdf', 'markdown', 'text', 'code'],
      required: true,
    },
    size: {
      type: Number,
      default: 0,
    },
    textLength: {
      type: Number,
      default: 0,
    },
    chunkCount: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['processing', 'ready', 'failed'],
      default: 'processing',
      index: true,
    },
    error: {
      type: String,
      default: '',
    },
    embeddingProvider: {
      type: String,
      enum: ['openai', 'local'],
      default: 'local',
    },
    embeddingModel: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

DocumentSchema.index({ user: 1, chatId: 1, status: 1 });

export default mongoose.model<IDocumentRecord>('Document', DocumentSchema);

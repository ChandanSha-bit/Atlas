import mongoose, { Schema, Document as MongooseDocument } from 'mongoose';

export interface IDocumentChunk extends MongooseDocument {
  user: mongoose.Types.ObjectId;
  document: mongoose.Types.ObjectId;
  chatId?: mongoose.Types.ObjectId | null;
  index: number;
  content: string;
  tokens: number;
  embedding: number[];
  createdAt: Date;
}

const DocumentChunkSchema = new Schema<IDocumentChunk>(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    document: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
      index: true,
    },
    chatId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Chat',
      default: null,
    },
    index: {
      type: Number,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    tokens: {
      type: Number,
      default: 0,
    },
    embedding: {
      type: [Number],
      default: [],
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

DocumentChunkSchema.index({ document: 1, index: 1 }, { unique: true });
DocumentChunkSchema.index({ user: 1, document: 1 });

export default mongoose.model<IDocumentChunk>('DocumentChunk', DocumentChunkSchema);

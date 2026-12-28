import mongoose, { Schema, Document } from 'mongoose';
import { DEFAULT_MODEL_ID } from '../services/ai/models';
import { DEFAULT_PERSONA_ID } from '../services/ai/personas';

export interface IMessageSource {
  documentId: string;
  title: string;
  filename?: string;
  chunkIndex: number;
  snippet?: string;
}

export interface IMessageSubdoc {
  _id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  type?: 'text' | 'image';
  imageUrl?: string;
  modelId?: string;
  sources?: IMessageSource[];
  timestamp?: Date;
}

export interface IChatDocument extends Document {
  user: mongoose.Types.ObjectId;
  title: string;
  messages: IMessageSubdoc[];
  modelId: string;
  persona: string;
  systemPrompt: string;
  contextSummary: string;
  summarizedCount: number;
  lastActive: Date;
}

const ChatSchema = new Schema<IChatDocument>({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  title: {
    type: String,
    default: 'New Conversation',
  },
  messages: [
    {
      role: {
        type: String,
        enum: ['user', 'assistant', 'system'],
        required: true,
      },
      content: {
        type: String,
        required: true,
      },
      type: {
        type: String,
        enum: ['text', 'image'],
        default: 'text',
      },
      imageUrl: {
        type: String,
      },
      modelId: {
        type: String,
      },
      sources: [
        {
          _id: false,
          documentId: { type: String, required: true },
          title: { type: String, required: true },
          filename: { type: String },
          chunkIndex: { type: Number, default: 0 },
          snippet: { type: String },
        },
      ],
      timestamp: {
        type: Date,
        default: Date.now,
      },
    },
  ],
  modelId: {
    type: String,
    default: DEFAULT_MODEL_ID,
  },
  persona: {
    type: String,
    default: DEFAULT_PERSONA_ID,
  },
  systemPrompt: {
    type: String,
    default: '',
    maxlength: 2000,
  },
  contextSummary: {
    type: String,
    default: '',
  },
  summarizedCount: {
    type: Number,
    default: 0,
  },
  lastActive: {
    type: Date,
    default: Date.now,
  },
});

export default mongoose.model<IChatDocument>('Chat', ChatSchema);

import { AIModelInfo } from './types';
import { isEnvConfigured } from '../../utils/env';

export const DEFAULT_MODEL_ID = 'openai/gpt-oss-120b';
export const SUMMARY_MODEL_ID = 'openai/gpt-oss-20b';

export const AI_MODELS: AIModelInfo[] = [
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B',
    description: 'Balanced flagship model for reasoning, writing and general tasks.',
    provider: 'groq',
    upstreamModel: 'openai/gpt-oss-120b',
    capability: 'balanced',
    contextWindow: 131072,
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B',
    description: 'Fastest responses for quick everyday questions.',
    provider: 'groq',
    upstreamModel: 'openai/gpt-oss-20b',
    capability: 'fast',
    contextWindow: 131072,
  },
  {
    id: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B',
    description: 'Specialised for code generation, debugging and refactoring.',
    provider: 'groq',
    upstreamModel: 'qwen/qwen3.8-27b',
    capability: 'coding',
    contextWindow: 32768,
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o mini',
    description: 'OpenAI fast, affordable model for everyday tasks.',
    provider: 'openai',
    upstreamModel: 'gpt-4o-mini',
    capability: 'fast',
    contextWindow: 128000,
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    description: 'OpenAI flagship multimodal model for demanding tasks.',
    provider: 'openai',
    upstreamModel: 'gpt-4o',
    capability: 'reasoning',
    contextWindow: 128000,
  },
];

export const getModelInfo = (id?: string | null): AIModelInfo | null => {
  if (!id) return null;
  return AI_MODELS.find((m) => m.id === id) || null;
};

export const isModelAvailable = (id?: string | null): boolean => {
  const model = getModelInfo(id);
  if (!model) return false;
  if (model.provider === 'openai') return isEnvConfigured('OPENAI_API_KEY');
  return true;
};

export const getAvailableModels = (): AIModelInfo[] =>
  AI_MODELS.filter((model) => isModelAvailable(model.id));

export const resolveModelInfo = (id?: string | null): AIModelInfo => {
  const requested = getModelInfo(id);
  if (requested && isModelAvailable(requested.id)) {
    return requested;
  }
  const fallback = getModelInfo(DEFAULT_MODEL_ID);
  if (fallback) return fallback;
  return AI_MODELS[0];
};

/** Fast, cheap model used for rolling conversation summarisation. */
export const getSummaryModel = (): AIModelInfo => {
  const fastGroq = getModelInfo(SUMMARY_MODEL_ID);
  if (fastGroq) return fastGroq;
  return getAvailableModels()[0] || AI_MODELS[0];
};

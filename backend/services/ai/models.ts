import { AIModelInfo } from './types';

export const DEFAULT_MODEL_ID = 'llama-3.3-70b-versatile';

export const AI_MODELS: AIModelInfo[] = [
  {
    id: 'llama-3.3-70b-versatile',
    label: 'Llama 3.3 70B',
    description: 'Balanced flagship model for reasoning, writing and general tasks.',
    provider: 'groq',
    upstreamModel: 'llama-3.3-70b-versatile',
    capability: 'balanced',
    contextWindow: 131072,
  },
  {
    id: 'llama-3.1-8b-instant',
    label: 'Llama 3.1 8B Instant',
    description: 'Fastest responses for quick everyday questions.',
    provider: 'groq',
    upstreamModel: 'llama-3.1-8b-instant',
    capability: 'fast',
    contextWindow: 131072,
  },
  {
    id: 'deepseek-r1-distill-llama-70b',
    label: 'DeepSeek R1 Distill 70B',
    description: 'Step-by-step reasoning for complex analysis and problem solving.',
    provider: 'groq',
    upstreamModel: 'deepseek-r1-distill-llama-70b',
    capability: 'reasoning',
    contextWindow: 131072,
  },
  {
    id: 'qwen-2.5-coder-32b',
    label: 'Qwen 2.5 Coder 32B',
    description: 'Specialised for code generation, debugging and refactoring.',
    provider: 'groq',
    upstreamModel: 'qwen-2.5-coder-32b',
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
    capability: 'balanced',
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
  if (model.provider === 'openai') return Boolean(process.env.OPENAI_API_KEY);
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
  const fastGroq = getModelInfo('llama-3.1-8b-instant');
  if (fastGroq) return fastGroq;
  return getAvailableModels()[0] || AI_MODELS[0];
};

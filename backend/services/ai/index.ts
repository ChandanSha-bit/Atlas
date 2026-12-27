import { ChatTurn } from './types';
import { isModelAvailable, resolveModelInfo } from './models';
import { completeProviderChat, streamProviderChat } from './providers';

export * from './types';
export {
  AI_MODELS,
  DEFAULT_MODEL_ID,
  getModelInfo,
  isModelAvailable,
  getAvailableModels,
  resolveModelInfo,
  getSummaryModel,
} from './models';
export {
  PERSONAS,
  DEFAULT_PERSONA_ID,
  MAX_SYSTEM_PROMPT_LENGTH,
  getPersona,
  getPublicPersonas,
  resolveSystemPrompt,
} from './personas';
export {
  estimateTokens,
  estimateMessageTokens,
  getContextTokenBudget,
  buildChatContext,
} from './context';
export { summarizeConversation } from './summarize';

export interface AIRequestOptions {
  modelId?: string | null;
  messages: ChatTurn[];
}

/** Streams assistant text deltas from the routed provider/model. */
export async function* streamChat({ modelId, messages }: AIRequestOptions): AsyncGenerator<string> {
  const model = resolveModelInfo(modelId);
  if (model.provider === 'openai' && !isModelAvailable(model.id)) {
    throw new Error('Selected model provider is not configured.');
  }
  yield* streamProviderChat(model, messages);
}

/** Returns a complete assistant response from the routed provider/model. */
export async function completeChat({ modelId, messages }: AIRequestOptions): Promise<string> {
  const model = resolveModelInfo(modelId);
  if (model.provider === 'openai' && !isModelAvailable(model.id)) {
    throw new Error('Selected model provider is not configured.');
  }
  return completeProviderChat(model, messages);
}

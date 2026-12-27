export type AIProviderId = 'groq' | 'openai';

export type ModelCapability = 'fast' | 'balanced' | 'reasoning' | 'coding';

export interface AIModelInfo {
  id: string;
  label: string;
  description: string;
  provider: AIProviderId;
  upstreamModel: string;
  capability: ModelCapability;
  contextWindow: number;
}

export interface ChatTurn {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface PersonaInfo {
  id: string;
  name: string;
  description: string;
  icon: string;
  systemPrompt: string;
}

export type PublicPersona = Omit<PersonaInfo, 'systemPrompt'>;

import Groq from 'groq-sdk';
import OpenAI from 'openai';
import { AIModelInfo, ChatTurn } from './types';

let groqClient: Groq | null = null;
let openaiClient: OpenAI | null = null;

const getGroq = (): Groq => {
  if (!groqClient) {
    groqClient = new Groq({ apiKey: process.env.GROQ_API_KEY });
  }
  return groqClient;
};

const getOpenAI = (): OpenAI => {
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openaiClient;
};

export async function* streamProviderChat(
  model: AIModelInfo,
  messages: ChatTurn[]
): AsyncGenerator<string> {
  if (model.provider === 'openai') {
    const stream = await getOpenAI().chat.completions.create({
      model: model.upstreamModel,
      messages: messages as any,
      stream: true,
    });
    for await (const chunk of stream) {
      const delta = chunk.choices?.[0]?.delta?.content || '';
      if (delta) yield delta;
    }
    return;
  }

  const stream = await getGroq().chat.completions.create({
    model: model.upstreamModel,
    messages: messages as any,
    stream: true,
  });
  for await (const chunk of stream as any) {
    const delta = chunk.choices?.[0]?.delta?.content || '';
    if (delta) yield delta;
  }
}

export const completeProviderChat = async (
  model: AIModelInfo,
  messages: ChatTurn[]
): Promise<string> => {
  if (model.provider === 'openai') {
    const completion = await getOpenAI().chat.completions.create({
      model: model.upstreamModel,
      messages: messages as any,
    });
    return (completion as any).choices?.[0]?.message?.content || '';
  }

  const completion = await getGroq().chat.completions.create({
    model: model.upstreamModel,
    messages: messages as any,
  });
  return (completion as any).choices?.[0]?.message?.content || '';
};

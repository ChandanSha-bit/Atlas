import { describe, it, expect } from 'bun:test';
import {
  buildChatContext,
  estimateTokens,
  estimateMessageTokens,
} from '../services/ai/context';
import {
  AI_MODELS,
  DEFAULT_MODEL_ID,
  getAvailableModels,
  getModelInfo,
  isModelAvailable,
  resolveModelInfo,
} from '../services/ai/models';
import {
  DEFAULT_PERSONA_ID,
  getPersona,
  getPublicPersonas,
  resolveSystemPrompt,
} from '../services/ai/personas';

describe('context management', () => {
  it('estimates tokens heuristic', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('12345678')).toBe(2);
    expect(estimateMessageTokens({ role: 'user', content: '12345678' })).toBe(6);
  });

  it('keeps short conversations intact with persona and summary ordered first', () => {
    const ctx = buildChatContext({
      messages: [
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi there' },
        { role: 'assistant', content: 'Generated image', type: 'image' },
        { role: 'user', content: 'How are you?' },
      ],
      systemPrompt: 'You are helpful.',
      summary: 'Earlier they greeted each other.',
      budget: 1000,
    });

    expect(ctx.overflow).toEqual([]);
    expect(ctx.messages[0]).toEqual({ role: 'system', content: 'You are helpful.' });
    expect(ctx.messages[1].role).toBe('system');
    expect(ctx.messages[1].content).toContain('Earlier they greeted each other.');
    expect(ctx.messages.slice(2)).toEqual([
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi there' },
      { role: 'user', content: 'How are you?' },
    ]);
    expect(ctx.overflowEndIndex).toBe(0);
  });

  it('moves older turns into overflow and keeps the most recent within budget', () => {
    const messages = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `Message number ${i}: ${'lorem ipsum dolor sit amet '.repeat(10)}`,
    }));

    const ctx = buildChatContext({ messages, systemPrompt: 'Be concise.', budget: 500 });

    expect(ctx.overflow.length).toBeGreaterThan(0);
    expect(ctx.recentCount).toBeGreaterThan(0);
    expect(ctx.overflowEndIndex).toBe(ctx.overflow.length);
    expect(ctx.messages[ctx.messages.length - 1]).toEqual(messages[messages.length - 1]);
    expect(ctx.messages[0]).toEqual({ role: 'system', content: 'Be concise.' });

    // Rolling summary: second pass with summary + summarizedCount has no overflow.
    const summarized = buildChatContext({
      messages,
      systemPrompt: 'Be concise.',
      summary: 'Earlier messages discussed lorem ipsum.',
      summarizedCount: ctx.overflowEndIndex,
      budget: 500,
    });
    expect(summarized.overflow).toEqual([]);
    expect(summarized.messages.some((m) => m.role === 'system' && m.content.includes('Earlier messages'))).toBe(true);
    expect(summarized.messages[summarized.messages.length - 1]).toEqual(messages[messages.length - 1]);
  });

  it('truncates an oversized single latest message', () => {
    const ctx = buildChatContext({
      messages: [{ role: 'user', content: 'x'.repeat(10000) }],
      budget: 500,
    });
    const last = ctx.messages[ctx.messages.length - 1];
    expect(last.content.length).toBeLessThan(3000);
    expect(last.content.endsWith('[truncated]')).toBe(true);
  });
});

describe('model registry & routing metadata', () => {
  it('exposes the default model and known capabilities', () => {
    const defaultModel = getModelInfo(DEFAULT_MODEL_ID);
    expect(defaultModel).not.toBeNull();
    expect(defaultModel!.provider).toBe('groq');
    const capabilities = new Set(AI_MODELS.map((m) => m.capability));
    expect(capabilities.has('fast')).toBe(true);
    expect(capabilities.has('reasoning')).toBe(true);
    expect(capabilities.has('coding')).toBe(true);
  });

  it('returns null for unknown models and falls back to the default', () => {
    expect(getModelInfo('does-not-exist')).toBeNull();
    expect(resolveModelInfo('does-not-exist').id).toBe(DEFAULT_MODEL_ID);
    expect(isModelAvailable('does-not-exist')).toBe(false);
  });

  it('only lists OpenAI models when OPENAI_API_KEY is configured', () => {
    const previous = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    expect(getAvailableModels().every((m) => m.provider === 'groq')).toBe(true);
    expect(isModelAvailable('gpt-4o-mini')).toBe(false);

    process.env.OPENAI_API_KEY = 'test-key';
    expect(getAvailableModels().some((m) => m.provider === 'openai')).toBe(true);
    expect(isModelAvailable('gpt-4o-mini')).toBe(true);

    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  });
});

describe('personas', () => {
  it('resolves preset prompts and custom instructions', () => {
    expect(getPersona('coder')).not.toBeNull();
    expect(resolveSystemPrompt('coder', '')).toContain('software engineer');
    expect(resolveSystemPrompt('custom', '  Speak like a pirate.  ')).toBe('Speak like a pirate.');
    expect(resolveSystemPrompt('unknown', 'ignored')).toBe(getPersona(DEFAULT_PERSONA_ID)!.systemPrompt);
  });

  it('hides system prompts from the public persona list', () => {
    const personas = getPublicPersonas();
    expect(personas.length).toBeGreaterThan(1);
    expect(personas.every((p) => !('systemPrompt' in p))).toBe(true);
  });
});

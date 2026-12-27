import { ChatTurn } from './types';

export interface ContextSourceMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  type?: string;
}

export const DEFAULT_CONTEXT_TOKEN_BUDGET = 6000;
export const RECENT_CONTEXT_RATIO = 0.65;

export const estimateTokens = (text: string): number =>
  Math.ceil((text || '').length / 4);

export const estimateMessageTokens = (message: { role: string; content: string }): number =>
  estimateTokens(message.content) + 4;

export const getContextTokenBudget = (): number => {
  const configured = Number(process.env.CONTEXT_TOKEN_BUDGET);
  if (Number.isFinite(configured) && configured >= 500) {
    return Math.floor(configured);
  }
  return DEFAULT_CONTEXT_TOKEN_BUDGET;
};

export interface BuildContextOptions {
  messages: ContextSourceMessage[];
  systemPrompt?: string;
  summary?: string;
  /** Number of leading (non-image) messages already folded into `summary`. */
  summarizedCount?: number;
  budget?: number;
}

export interface ChatContext {
  /** Ready-to-send messages: [system prompt, summary, ...recent turns]. */
  messages: ChatTurn[];
  /** Older messages that still need to be folded into the rolling summary. */
  overflow: ChatTurn[];
  /** New summarizedCount value after `overflow` is summarised. */
  overflowEndIndex: number;
  recentCount: number;
}

const SUMMARY_PREFIX = 'Summary of earlier conversation:\n';

/**
 * Plans the model context for a chat:
 * - Drops image messages (they are not text turns for the LLM).
 * - Keeps the most recent turns within the token budget.
 * - Returns older turns as `overflow` so the caller can fold them into a rolling summary.
 */
export const buildChatContext = ({
  messages,
  systemPrompt = '',
  summary = '',
  summarizedCount = 0,
  budget = getContextTokenBudget(),
}: BuildContextOptions): ChatContext => {
  const textMessages: ChatTurn[] = messages
    .filter((m) => m.type !== 'image' && typeof m.content === 'string' && m.content.length > 0)
    .map((m) => ({ role: m.role, content: m.content }));

  const count = Math.min(Math.max(0, summarizedCount), textMessages.length);
  const summaryText = (summary || '').trim();
  const promptText = (systemPrompt || '').trim();

  const fixedTokens =
    (promptText ? estimateTokens(promptText) + 4 : 0) +
    (summaryText ? estimateTokens(SUMMARY_PREFIX + summaryText) + 4 : 0);

  const available = Math.max(128, budget - fixedTokens);
  const tail = textMessages.slice(count);
  const tailTokens = tail.reduce((sum, m) => sum + estimateMessageTokens(m), 0);

  let recent: ChatTurn[] = tail;
  let recentStart = count;

  if (tailTokens > available) {
    const recentBudget = Math.max(64, Math.floor(available * RECENT_CONTEXT_RATIO));
    recent = [];
    let used = 0;

    for (let i = tail.length - 1; i >= 0; i--) {
      const message = tail[i];
      const tokens = estimateMessageTokens(message);
      if (recent.length > 0 && used + tokens > recentBudget) {
        break;
      }
      recent.unshift(message);
      used += tokens;
      recentStart = count + i;
    }

    // Ensure the very latest turn (even if huge) fits by truncating its content.
    if (recent.length === 1 && estimateMessageTokens(recent[0]) > available) {
      const latest = recent[0];
      const maxChars = Math.max(64, available * 4 - 4);
      recent = [
        {
          role: latest.role,
          content: latest.content.slice(0, maxChars) + '\n\u2026[truncated]',
        },
      ];
    }
  }

  const overflow = textMessages.slice(count, recentStart);

  const result: ChatTurn[] = [];
  if (promptText) {
    result.push({ role: 'system', content: promptText });
  }
  if (summaryText) {
    result.push({ role: 'system', content: SUMMARY_PREFIX + summaryText });
  }
  result.push(...recent);

  return {
    messages: result,
    overflow,
    overflowEndIndex: count + overflow.length,
    recentCount: recent.length,
  };
};

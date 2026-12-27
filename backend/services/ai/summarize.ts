import { ChatTurn } from './types';
import { getSummaryModel } from './models';
import { completeProviderChat } from './providers';

const MAX_TRANSCRIPT_CHARS = 12000;

/**
 * Folds older turns into a concise rolling summary, merging any previous summary.
 */
export const summarizeConversation = async (
  overflow: ChatTurn[],
  previousSummary = ''
): Promise<string> => {
  if (overflow.length === 0) return previousSummary.trim();

  const transcript = overflow
    .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
    .join('\n')
    .slice(-MAX_TRANSCRIPT_CHARS);

  const previous = previousSummary.trim();

  const prompt = [
    previous ? `Existing summary of the conversation so far:\n${previous}\n` : '',
    `Newer conversation messages to merge into the summary:\n${transcript}`,
    '',
    'Write one updated, concise summary that preserves key facts, user preferences, decisions, open questions, and important context needed to continue the conversation. Use plain text, at most 200 words.',
  ]
    .filter(Boolean)
    .join('\n');

  const summary = await completeProviderChat(getSummaryModel(), [
    {
      role: 'system',
      content:
        'You compress chat history into accurate, concise memory summaries. Never invent details that are not in the messages.',
    },
    { role: 'user', content: prompt },
  ]);

  return summary.trim();
};

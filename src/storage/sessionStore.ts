import { ChatMessage, SessionSummary, StoredSession } from '../types';

const MAX_STORED_SESSIONS = 30;
const MAX_TOOL_OUTPUT_CHARS = 1500;

/**
 * Generates a concise session title from the first user prompt.
 */
export function buildSessionTitle(firstPrompt: string): string {
  const cleaned = firstPrompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return 'New Chat';
  }
  return cleaned.length > 52 ? `${cleaned.slice(0, 52)}…` : cleaned;
}

/**
 * Strips heavy base64 image payloads before persisting LLM history to disk.
 */
export function sanitizeLlmHistory(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((msg) => {
    if (Array.isArray(msg.content)) {
      const textParts = msg.content
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n');
      return { ...msg, content: textParts || '[image attachment]' };
    }
    return { ...msg };
  });
}

/**
 * Upserts a session into the stored session list (sorted newest first, capped at MAX_STORED_SESSIONS).
 */
export function upsertStoredSession(
  existing: StoredSession[],
  session: StoredSession
): StoredSession[] {
  const sanitized: StoredSession = {
    ...session,
    llmHistory: sanitizeLlmHistory(session.llmHistory),
    uiTurns: session.uiTurns.map((t) => ({
      ...t,
      tools: t.tools.map((tool) => ({
        ...tool,
        output: tool.output ? tool.output.slice(0, MAX_TOOL_OUTPUT_CHARS) : undefined,
      })),
    })),
  };

  const filtered = existing.filter((s) => s.id !== sanitized.id);
  const next = [sanitized, ...filtered];
  next.sort((a, b) => b.updatedAt - a.updatedAt);
  return next.slice(0, MAX_STORED_SESSIONS);
}

/**
 * Converts stored sessions to lightweight summaries for the sidebar History list.
 */
export function toSessionSummaries(sessions: StoredSession[]): SessionSummary[] {
  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    mode: s.mode,
    model: s.model,
    updatedAt: s.updatedAt,
    turnCount: s.uiTurns.length,
  }));
}

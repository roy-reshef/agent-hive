/**
 * Claude Code turns for the Missions timeline.
 *
 * WHAT: each stretch of agent work, from the prompt or the job notice that
 * started it to its last message, and whether your prompt started it.
 * WHY a job notice splits a turn: the parser keeps a task notification as a
 * result of its job, not as a message, so the agent's answer to it stays in
 * the turn before. Without the split, one bar would also cover the time the
 * agent waited for the notice.
 * WHY a cron or a /loop prompt is not yours: claude types the prompt of
 * CronCreate (and of ScheduleWakeup) as a user message when it fires, so the
 * parser counts it as your input. The text is the same as the call's prompt.
 *
 * @module ingest/providers/claude-code/timeline
 */

import type Database from 'better-sqlite3';
import type { MissionTurn } from '@/types/missions';

/** Most characters of a prompt on the timeline. WHY: it shows in a tooltip. */
export const TIMELINE_PROMPT_CHARS = 160;

/** One message of a session, as the turn rules read it. */
export interface TimelineMessage {
  role: string;
  /** A user message that starts a turn (the parser's is_real_user_input) */
  real: boolean;
  /** A real message whose text is the prompt of a cron or a /loop wake-up */
  self: boolean;
  /** An assistant message that calls a tool */
  tool: boolean;
  at: string;
  /** The prompt of a real message, cut */
  text: string | null;
}

/**
 * The work stretches of one session, oldest first.
 *
 * Rules: a real user message starts a stretch. A task notice that comes
 * after an assistant message with no tool call (the agent stopped and
 * waited) starts a new stretch at the notice; that stretch is not yours.
 * Every other message moves the end of the open stretch.
 *
 * @param messages - The session's messages in order; the first of each turn is its prompt
 * @param noticeMs - The times of the session's task notices
 */
export function turnSpans(messages: readonly TimelineMessage[], noticeMs: readonly number[]): MissionTurn[] {
  const spans: MissionTurn[] = [];
  let open: MissionTurn | null = null;
  let prev: TimelineMessage | null = null;
  for (const message of messages) {
    const atMs = Date.parse(message.at);
    const waited = prev?.role === 'assistant' && !prev.tool ? Date.parse(prev.at) : null;
    const notice = waited === null ? undefined : noticeMs.find((ms) => ms > waited && ms <= atMs);
    if (message.real) {
      if (open) spans.push(open);
      open = { start: message.at, end: message.at, byYou: !message.self, text: (message.text ?? '').trim() };
    } else if (open && notice !== undefined) {
      spans.push(open);
      open = { start: new Date(notice).toISOString(), end: message.at, byYou: false, text: '' };
    } else if (open) {
      open.end = message.at;
    }
    prev = message;
  }
  if (open) spans.push(open);
  return spans;
}

/**
 * The work stretches of some sessions that touch the time since sinceMs, oldest first.
 *
 * WHY whole turns: a turn that started before sinceMs still needs its prompt,
 * or its stretch would look like it did not come from you.
 *
 * @param db         - Open DB
 * @param sessionIds - The sessions
 * @param sinceMs    - The start of the time span
 */
export function readTurnSpans(db: Database.Database, sessionIds: readonly string[], sinceMs: number): MissionTurn[] {
  if (sessionIds.length === 0) return [];
  const marks = sessionIds.map(() => '?').join(', ');
  const rows = db.prepare(`
    SELECT m.session_id AS sessionId, m.role, m.is_real_user_input AS real, m.has_tool_use AS tool, m.timestamp AS at,
      CASE WHEN m.is_real_user_input = 1 THEN substr(m.content, 1, ${TIMELINE_PROMPT_CHARS}) END AS text,
      m.is_real_user_input = 1 AND trim(m.content) IN (
        SELECT trim(json_extract(input_json, '$.prompt')) FROM tool_calls
        WHERE session_id = m.session_id AND name IN ('CronCreate', 'ScheduleWakeup') AND json_valid(input_json)
      ) AS self
    FROM messages m
    JOIN (
      SELECT DISTINCT session_id, turn_index FROM messages
      WHERE session_id IN (${marks}) AND timestamp >= ? AND turn_index IS NOT NULL
    ) recent ON recent.session_id = m.session_id AND recent.turn_index = m.turn_index
    WHERE m.timestamp IS NOT NULL
    ORDER BY m.session_id, m.ordinal
  `).all(...sessionIds, new Date(sinceMs).toISOString()) as Array<{
    sessionId: string; role: string; real: number; tool: number; at: string; text: string | null; self: number;
  }>;
  const notices = db.prepare(`
    SELECT tc.session_id AS sessionId, tre.timestamp AS at FROM tool_result_events tre
    JOIN tool_calls tc ON tc.id = tre.tool_call_id
    WHERE tc.session_id IN (${marks}) AND tre.timestamp IS NOT NULL AND tre.content LIKE '<task-notification>%'
  `).all(...sessionIds) as Array<{ sessionId: string; at: string }>;

  const bySession = new Map<string, TimelineMessage[]>();
  for (const row of rows) {
    const list = bySession.get(row.sessionId) ?? [];
    list.push({ role: row.role, real: row.real === 1, self: row.self === 1, tool: row.tool === 1, at: row.at, text: row.text });
    bySession.set(row.sessionId, list);
  }
  return [...bySession].flatMap(([sessionId, messages]) => turnSpans(
    messages,
    notices.filter((notice) => notice.sessionId === sessionId).map((notice) => Date.parse(notice.at)),
  )).filter((span) => Date.parse(span.end) >= sinceMs)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

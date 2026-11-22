/**
 * Missions API: GET /api/v1/missions
 *
 * WHAT: the missions, newest activity first. A mission is the root sessions
 * with the same name you gave (/rename) in one profile. For the newest
 * session of each: claude's latest recap, your last prompt, the agent's last
 * text reply, the start times of your prompts and the files it changed.
 * Accepts ?source=.
 * WHY no model: these are facts from the transcript. The page counts what is
 * new since you last looked; that time lives in the browser (seen sessions).
 * WHY a window and the panes: a mission with no activity for a week is
 * left; one that still runs in agenthive tmux is not, however old.
 *
 * @module ingest/api/missions
 */

import { Hono } from 'hono';
import type Database from 'better-sqlite3';
import { getDatabase } from '../db/index.js';
import { updatedAtExpr } from './sessions.js';
import { profileOfPath } from './profiles.js';
import { signalsOf } from './live-agents.js';
import { tmuxSocketFromEnv } from '../terminal/control.js';
import { listSessionPanes } from '../terminal/tmux.js';
import { isTraceSource, type TraceSource } from '../../types/trace.js';
import type { Mission, MissionEdit, MissionText, MissionsResponse } from '../../types/missions.js';

export const missionsRoutes = new Hono();

/** A mission with no activity for this long leaves the page, unless its session runs in a pane. */
export const MISSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Most prompt times per mission: enough to count a long day since your last look. */
export const MISSION_TURN_LIMIT = 200;
/** Most changed files per mission. */
export const MISSION_EDIT_LIMIT = 100;
/** Most characters of a prompt or a reply. WHY: the card shows a few lines. */
const TEXT_CHARS = 600;

interface MissionRow {
  id: string;
  source: string;
  project: string;
  name: string;
  git_branch: string | null;
  file_path: string;
  recap: string | null;
  recap_at: string | null;
  updated_at: string | null;
}

/**
 * One text from a message row, or null when there is none.
 *
 * @param row - content and timestamp of a message
 */
function textOf(row: { content: string; timestamp: string | null } | undefined): MissionText | null {
  const text = row?.content.trim();
  return text ? { text, at: row?.timestamp ?? null } : null;
}

/**
 * The facts of one mission from its newest session.
 *
 * @param db       - Open DB
 * @param row      - The newest session
 * @param sessions - How many sessions have the mission's name
 */
function buildMission(db: Database.Database, row: MissionRow, sessions: number): Mission {
  const userPrompt = "role = 'user' AND is_real_user_input = 1";
  const lastAsk = db.prepare(`
    SELECT substr(content, 1, ${TEXT_CHARS}) AS content, timestamp FROM messages
    WHERE session_id = ? AND ${userPrompt} ORDER BY ordinal DESC LIMIT 1
  `).get(row.id) as { content: string; timestamp: string | null } | undefined;
  // WHY trim: most assistant messages hold only tool calls, so their text is empty.
  const lastAnswer = db.prepare(`
    SELECT substr(content, 1, ${TEXT_CHARS}) AS content, timestamp FROM messages
    WHERE session_id = ? AND role = 'assistant' AND trim(content) != '' ORDER BY ordinal DESC LIMIT 1
  `).get(row.id) as { content: string; timestamp: string | null } | undefined;
  const turnTimes = (db.prepare(`
    SELECT timestamp FROM messages
    WHERE session_id = ? AND ${userPrompt} AND timestamp IS NOT NULL ORDER BY ordinal DESC LIMIT ?
  `).all(row.id, MISSION_TURN_LIMIT) as Array<{ timestamp: string }>).map((turn) => turn.timestamp);
  // The Edit category holds the tools that change a file; the provider's hint is its path.
  const edits = db.prepare(`
    SELECT ${signalsOf(row.source).inputHintSql} AS path, MAX(m.timestamp) AS at
    FROM tool_calls tc
    JOIN messages m ON m.session_id = tc.session_id AND m.ordinal = tc.message_ordinal
    WHERE tc.session_id = ? AND tc.category = 'Edit' AND tc.status = 'success' AND m.timestamp IS NOT NULL
    GROUP BY path HAVING path IS NOT NULL
    ORDER BY at DESC LIMIT ?
  `).all(row.id, MISSION_EDIT_LIMIT) as MissionEdit[];

  return {
    name: row.name,
    profile: profileOfPath(row.file_path) ?? '',
    sessionId: row.id,
    project: row.project,
    branch: row.git_branch,
    sessions,
    updatedAt: row.updated_at,
    recap: row.recap ? { text: row.recap, at: row.recap_at } : null,
    lastAsk: textOf(lastAsk),
    lastAnswer: textOf(lastAnswer),
    turnTimes,
    edits,
  };
}

/**
 * The missions, newest activity first.
 *
 * @param db         - Open DB
 * @param nowMs      - Current time
 * @param paneIds    - Session ids that run in an agenthive tmux pane: in the list however old
 * @param source     - Optional provider id: only its sessions (the BFF scopes by its [tool])
 */
export function listMissions(
  db: Database.Database,
  nowMs: number,
  paneIds: readonly string[] = [],
  source?: TraceSource,
): MissionsResponse {
  const recent = `${updatedAtExpr('s')} >= ?`;
  const where = [
    's.user_named = 1',
    "COALESCE(s.name, '') != ''",
    // A subagent is part of its root's mission.
    "COALESCE(s.relationship_type, 'root') != 'subagent'",
    paneIds.length ? `(${recent} OR s.id IN (${paneIds.map(() => '?').join(', ')}))` : recent,
  ];
  const params: string[] = [new Date(nowMs - MISSION_WINDOW_MS).toISOString(), ...paneIds];
  if (source) {
    where.push('s.source = ?');
    params.push(source);
  }
  const rows = db.prepare(`
    SELECT s.id, s.source, s.project, s.name, s.git_branch, s.file_path, s.recap, s.recap_at,
      ${updatedAtExpr('s')} AS updated_at
    FROM sessions s
    WHERE ${where.join(' AND ')}
    ORDER BY updated_at DESC, s.id
  `).all(...params) as MissionRow[];

  // The rows come newest first, so the first row of a name is the mission's newest session.
  const byMission = new Map<string, { newest: MissionRow; sessions: number }>();
  for (const row of rows) {
    const key = `${profileOfPath(row.file_path) ?? ''}\n${row.name}`;
    const mission = byMission.get(key);
    if (mission) mission.sessions++;
    else byMission.set(key, { newest: row, sessions: 1 });
  }
  return {
    missions: [...byMission.values()].map(({ newest, sessions }) => buildMission(db, newest, sessions)),
    generatedAt: new Date(nowMs).toISOString(),
  };
}

missionsRoutes.get('/api/v1/missions', async (c) => {
  const rawSource = c.req.query('source');
  if (rawSource && !isTraceSource(rawSource)) return c.json({ error: 'Invalid source parameter' }, 400);
  const source = rawSource && isTraceSource(rawSource) ? rawSource : undefined;
  // No tmux gives no panes: the time window only.
  const panes = await listSessionPanes(tmuxSocketFromEnv());
  return c.json(listMissions(getDatabase(), Date.now(), [...panes.keys()], source));
});

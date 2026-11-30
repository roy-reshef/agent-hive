/**
 * Missions API: GET /api/v1/missions
 *
 * WHAT: the missions, newest activity first. A mission is the root sessions
 * with the same name you gave (/rename) in one profile. A live root session
 * you did not name is a mission of its own (unnamed), so the page can show it
 * while it runs in a pane or needs you. For the newest
 * session of each: claude's latest recap, your last prompt, the agent's last
 * text reply, the start times of your prompts and the files it changed.
 * For all its sessions: the timeline of the last MISSION_TIMELINE_MS (the
 * turns and the background jobs, see LiveSignals.readTimeline).
 * Accepts ?source=.
 * WHY no model: these are facts from the transcript. The page counts what is
 * new since you last looked; that time lives in the browser (seen sessions).
 * WHY a window and the panes: a mission with no activity for a week is
 * left; one that still runs in agenthive tmux is not, however old.
 * WHY the pins: a mission you pinned is listed however old it is
 * (pinnedOnly when only the pin lists it), so its card can resume it.
 *
 * @module ingest/api/missions
 */

import { Hono } from 'hono';
import { homedir } from 'os';
import type Database from 'better-sqlite3';
import { getDatabase } from '../db/index.js';
import { liveThresholdIso, updatedAtExpr } from './sessions.js';
import { profileOfPath } from './profiles.js';
import { signalsOf } from './live-agents.js';
import { tmuxSocketFromEnv } from '../terminal/control.js';
import { listSessionPanes } from '../terminal/tmux.js';
import { listPins, missionOfSession, pinnedSessionIds, type MissionPin } from '../db/pins.js';
import { isTraceSource, type TraceSource } from '../../types/trace.js';
import type { Mission, MissionEdit, MissionText, MissionsResponse } from '../../types/missions.js';

export const missionsRoutes = new Hono();

/** A mission with no activity for this long leaves the page, unless its session runs in a pane. */
export const MISSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Most prompt times per mission: enough to count a long day since your last look. */
export const MISSION_TURN_LIMIT = 200;
/** Most changed files per mission. */
export const MISSION_EDIT_LIMIT = 100;
/** The span of the timeline data. WHY 24 h: the longest span the page offers. */
export const MISSION_TIMELINE_MS = 24 * 60 * 60 * 1000;
/** Most characters of a prompt or a reply. WHY: the card shows a few lines. */
const TEXT_CHARS = 600;

interface MissionRow {
  id: string;
  source: string;
  project: string;
  name: string;
  user_named: number;
  git_branch: string | null;
  file_path: string;
  cwd: string | null;
  recap: string | null;
  recap_at: string | null;
  updated_at: string | null;
}

/**
 * A changed file's path as the card shows it.
 *
 * WHAT: relative to the session folder when the file is in it, ~/... when it
 * is in the home folder, else as is.
 * WHY: absolute paths are long and start the same; the end is what differs.
 *
 * @param path - The absolute path from the tool call
 * @param cwd  - The session folder, null when unknown
 * @param home - The home folder
 */
export function displayPath(path: string, cwd: string | null, home: string): string {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1);
  if (home && path.startsWith(`${home}/`)) return `~/${path.slice(home.length + 1)}`;
  return path;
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
 * The facts of one mission from its newest session, and the timeline of all its sessions.
 *
 * @param db         - Open DB
 * @param row        - The newest session
 * @param sessionIds - All its sessions in the window, the newest first
 * @param nowMs      - Current time
 * @param pin        - Its pin, and whether only the pin lists it; null when not pinned
 */
function buildMission(
  db: Database.Database,
  row: MissionRow,
  sessionIds: readonly string[],
  nowMs: number,
  pin: { pin: MissionPin; only: boolean } | null,
): Mission {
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
  const home = homedir();

  return {
    name: row.name,
    ...(row.user_named ? {} : { unnamed: true as const }),
    ...(pin && { pinnedAt: pin.pin.pinnedAt }),
    ...(pin?.only && { pinnedOnly: true as const }),
    profile: profileOfPath(row.file_path) ?? '',
    sessionId: row.id,
    project: row.project,
    branch: row.git_branch,
    sessions: sessionIds.length,
    updatedAt: row.updated_at,
    recap: row.recap ? { text: row.recap, at: row.recap_at } : null,
    lastAsk: textOf(lastAsk),
    lastAnswer: textOf(lastAnswer),
    turnTimes,
    edits: edits.map((edit) => ({ ...edit, path: displayPath(edit.path, row.cwd, home) })),
    timeline: signalsOf(row.source).readTimeline(db, sessionIds, nowMs - MISSION_TIMELINE_MS, nowMs),
  };
}

/**
 * The missions, newest activity first.
 *
 * @param db         - Open DB
 * @param nowMs      - Current time
 * @param paneIds    - Session ids that run in an agenthive tmux pane: in the list however old
 *
 * WHY the live window for unnamed sessions: the page shows one only while it
 * runs in a pane or needs you, and only a live agent can. The live agents use
 * the same window.
 * @param source     - Optional provider id: only its sessions (the BFF scopes by its [tool])
 */
export function listMissions(
  db: Database.Database,
  nowMs: number,
  paneIds: readonly string[] = [],
  source?: TraceSource,
): MissionsResponse {
  const profileOf = (filePath: string) => profileOfPath(filePath) ?? '';
  const pins = listPins(db);
  const pinnedIds = [...pinnedSessionIds(db, profileOf, pins)];
  const since = `${updatedAtExpr('s')} >= ?`;
  const listed = [...paneIds, ...pinnedIds];
  const inPaneOrPinned = listed.length ? ` OR s.id IN (${listed.map(() => '?').join(', ')})` : '';
  const where = [
    `((s.user_named = 1 AND COALESCE(s.name, '') != '' AND (${since}${inPaneOrPinned})) OR (s.user_named = 0 AND (${since}${inPaneOrPinned})))`,
    // A subagent is part of its root's mission.
    "COALESCE(s.relationship_type, 'root') != 'subagent'",
  ];
  const windowIso = new Date(nowMs - MISSION_WINDOW_MS).toISOString();
  const liveIso = liveThresholdIso(nowMs);
  const params: string[] = [windowIso, ...listed, liveIso, ...listed];
  if (source) {
    where.push('s.source = ?');
    params.push(source);
  }
  const rows = db.prepare(`
    SELECT s.id, s.source, s.project, COALESCE(s.name, '') AS name, s.user_named, s.git_branch, s.file_path, s.cwd, s.recap, s.recap_at,
      ${updatedAtExpr('s')} AS updated_at
    FROM sessions s
    WHERE ${where.join(' AND ')}
    ORDER BY updated_at DESC, s.id
  `).all(...params) as MissionRow[];

  // The rows come newest first, so the first row of a name is the mission's newest session.
  // An unnamed session is its own mission: Claude's title is no name you chose.
  // A mission is active when one of its sessions is in its window or in a pane; else only its pin lists it.
  const panes = new Set(paneIds);
  const isActive = (row: MissionRow) => panes.has(row.id) || (row.updated_at ?? '') >= (row.user_named ? windowIso : liveIso);
  const byMission = new Map<string, { newest: MissionRow; sessionIds: string[]; active: boolean }>();
  for (const row of rows) {
    const key = missionOfSession(row, profileOf).key;
    const mission = byMission.get(key);
    if (mission) {
      mission.sessionIds.push(row.id);
      mission.active ||= isActive(row);
    } else byMission.set(key, { newest: row, sessionIds: [row.id], active: isActive(row) });
  }
  const pinByKey = new Map(pins.map((pin) => [pin.key, pin]));
  // WHY by session too: an unnamed pinned session that got a name later keeps its pin.
  const pinOf = (key: string, sessionIds: readonly string[]) =>
    pinByKey.get(key) ?? pins.find((pin) => sessionIds.includes(pin.sessionId)) ?? null;
  return {
    missions: [...byMission.entries()].map(([key, { newest, sessionIds, active }]) => {
      const pin = pinOf(key, sessionIds);
      return buildMission(db, newest, sessionIds, nowMs, pin && { pin, only: !active });
    }),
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

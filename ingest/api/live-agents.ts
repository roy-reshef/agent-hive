/**
 * Live agents API: GET /api/v1/live-agents
 *
 * WHAT: the live root sessions (LIVE rule: active or idle, last activity
 * within LIVE_WINDOW_MS and no exit record at the end of the transcript, or
 * a live pane in the agenthive tmux server) with
 * what each does now, then the claude panes that have no transcript yet (see
 * paneOnlyAgents). For each: its current and recent tools, loaded skills, live
 * subagents and output rate. Accepts ?profile=.
 *
 * WHY its own endpoint: the Hive needs a few records per live session, not
 * the session list or turn assembly. Live sessions are few, so a handful of
 * indexed queries per session stays cheap on every refresh.
 *
 * WHY the tmux pane counts: a session that waits for its user writes nothing,
 * so the time rule sends its bee home after 10 minutes, while the claude
 * process still runs and needs the user. A tagged pane proves the process runs.
 *
 * @module ingest/api/live-agents
 */

import { closeSync, fstatSync, openSync, readSync } from 'fs';
import { Hono } from 'hono';
import type Database from 'better-sqlite3';
import { getDatabase } from '../db/index.js';
import { liveThresholdIso, updatedAtExpr } from './sessions.js';
import { profileFilter, profileOfPath, UNKNOWN_PROFILE_ERROR } from './profiles.js';
import { tmuxSocketFromEnv } from '../terminal/control.js';
import { capturePaneScreen, listSessionPanes, type SessionPane } from '../terminal/tmux.js';
import {
  contextTokensOf,
  deriveLiveState,
  paneOnlyAgents,
  toLiveTool,
  withPaneDialogs,
  type PaneDialogsSeen,
  withPanes,
  type RecentMessage,
  type RecentTool,
} from './live-agents-model.js';
import { PROVIDERS } from '../providers/index.js';
import type { BackgroundWork, LiveSignals } from '../providers/types.js';
import { lastSentences, shortLine } from '../text.js';
import { isTraceSource, type TraceSource } from '../../types/trace.js';
import type { LiveAgent, LiveAgentsResponse, LiveWorker } from '../../types/hive.js';
import { readAutomationSettings } from '../db/automation-settings.js';
import { factoryItemsOfTmux, factoryItemView } from '../db/factory-items.js';
import { automationValues } from '../automation/settings.js';

export const liveAgentsRoutes = new Hono();

/** How many recent tool calls each agent carries, for the page to replay. */
const RECENT_TOOLS = 12;
/** How many recent messages the state rules read. */
const RECENT_MESSAGES = 8;
/** How many sentences of its last reply a waiting agent carries. */
const REPLY_SENTENCES = 3;
/** The most characters of that text. WHY: a Message center card shows a few lines. */
const REPLY_CHARS = 400;
/** How much of the reply's end the query reads: enough for REPLY_SENTENCES of a normal reply. */
const REPLY_READ_CHARS = 2000;


/** How much of a transcript's end exitedFromTail reads. */
const TAIL_BYTES = 64 * 1024;

/**
 * The last lines of a file, oldest first; none when it cannot be read.
 * WHY only the end: a transcript can be many MB, and the exit record is last.
 *
 * @param filePath - The transcript
 */
function readTailLines(filePath: string): string[] {
  let fd: number | undefined;
  try {
    fd = openSync(filePath, 'r');
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return buffer.toString('utf8').split('\n').filter((line) => line.trim());
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The live rules of a provider id, as stored in sessions.source.
 *
 * WHY a fallback to the first provider: a DB from an older version can hold
 * rows of a provider id that is gone. They got the Claude Code rules before.
 *
 * @param source - sessions.source
 */
export function signalsOf(source: string): LiveSignals {
  return (isTraceSource(source) ? PROVIDERS[source] : Object.values(PROVIDERS)[0]).live;
}

/**
 * The live rules of a session's provider.
 *
 * @param db        - Open DB
 * @param sessionId - The session
 */
export function signalsOfSession(db: Database.Database, sessionId: string): LiveSignals {
  const row = db.prepare('SELECT source FROM sessions WHERE id = ?').get(sessionId) as { source: string } | undefined;
  return signalsOf(row?.source ?? '');
}

/**
 * True when the agent process of a session has exited, by its provider's rules
 * (see LiveSignals.exitedFromTail). The terminal routes ask it before a resume.
 *
 * @param db        - Open DB
 * @param sessionId - The session
 */
export function sessionExited(db: Database.Database, sessionId: string): boolean {
  const row = db.prepare('SELECT source, file_path FROM sessions WHERE id = ?').get(sessionId) as
    | { source: string; file_path: string }
    | undefined;
  return row ? signalsOf(row.source).exitedFromTail(readTailLines(row.file_path)) : false;
}

/**
 * The work a session has going on without its user, by its provider's rules
 * (see LiveSignals.readBackground). The terminal routes use it to cancel jobs.
 *
 * @param db             - Open DB
 * @param sessionId      - The session
 * @param nowMs          - Current time
 * @param processStartMs - When its agent process started (pane start), if known
 */
export function readBackground(db: Database.Database, sessionId: string, nowMs: number, processStartMs?: number): BackgroundWork {
  return signalsOfSession(db, sessionId).readBackground(db, sessionId, nowMs, processStartMs);
}

interface SessionRow {
  id: string;
  source: string;
  project: string;
  name: string | null;
  git_branch: string | null;
  file_path: string;
  user_message_count: number;
  started_at: string | null;
  updated_at: string | null;
}

/**
 * Read the last records of one session and derive what it does now.
 *
 * @param db            - Open DB
 * @param sessionId     - The session
 * @param fallbackSince - Its start time, for a session with no messages yet
 * @param signals       - The session's provider rules
 */
function readActivity(db: Database.Database, sessionId: string, fallbackSince: string | null, signals: LiveSignals) {
  const messages = db.prepare(`
    SELECT ordinal, role, substr(content, 1, 120) AS content, timestamp, model, token_usage_json
    FROM messages WHERE session_id = ? ORDER BY ordinal DESC LIMIT ?
  `).all(sessionId, RECENT_MESSAGES) as Array<RecentMessage & { model: string | null; token_usage_json: string | null }>;

  const toolRows = db.prepare(`
    SELECT tc.tool_id, tc.name, tc.status, tc.message_ordinal, m.timestamp, ${signals.inputHintSql} AS hint
    FROM tool_calls tc
    LEFT JOIN messages m ON m.session_id = tc.session_id AND m.ordinal = tc.message_ordinal
    WHERE tc.session_id = ?
    ORDER BY tc.id DESC LIMIT ?
  `).all(sessionId, RECENT_TOOLS) as Array<{
    tool_id: string; name: string; status: 'pending' | 'success' | 'error';
    message_ordinal: number; timestamp: string | null; hint: unknown;
  }>;
  const tools: RecentTool[] = toolRows.reverse().map((tool) => ({
    id: tool.tool_id,
    name: tool.name,
    ...signals.describeTool(tool.name, typeof tool.hint === 'string' ? tool.hint : null),
    status: tool.status,
    at: tool.timestamp,
    messageOrdinal: tool.message_ordinal,
  }));

  return { messages, tools, derived: deriveLiveState(messages, tools, fallbackSince, signals.systemMarkers) };
}

/**
 * The last sentences of a session's last text reply in its current turn.
 *
 * WHAT: the newest assistant message with text after your last prompt, cut
 * to its last REPLY_SENTENCES sentences (lastSentences).
 * WHY the current turn only: a question or a permission prompt can come
 * with no text, and a reply from an earlier turn would then look like the
 * words of this wait.
 * WHY only the end of the text: a reply can be long, and its end holds the
 * result or the question.
 *
 * @param db        - Open DB
 * @param sessionId - The session
 * @returns The text, or undefined when this turn has none
 */
function readLastReply(db: Database.Database, sessionId: string): string | undefined {
  const row = db.prepare(`
    SELECT substr(content, -${REPLY_READ_CHARS}) AS content FROM messages
    WHERE session_id = ? AND role = 'assistant' AND trim(content) != ''
      AND ordinal > COALESCE((SELECT MAX(ordinal) FROM messages
        WHERE session_id = ? AND role = 'user' AND is_real_user_input = 1), -1)
    ORDER BY ordinal DESC LIMIT 1
  `).get(sessionId, sessionId) as { content: string } | undefined;
  return (row && lastSentences(row.content, REPLY_SENTENCES, REPLY_CHARS)) || undefined;
}

/** A worker with no running tool and no write for this long is done. */
export const WORKER_IDLE_MS = 2 * 60 * 1000;

/**
 * The workers of a main session that still work.
 *
 * WHY "still work": a subagent stays in the LIVE window for 10 minutes after
 * its last write. Its bee should fly home when it is done: when its last
 * record is a final reply (state "waiting"), or when it has no running tool
 * and wrote nothing for WORKER_IDLE_MS (it ended with a tool call, such as a
 * hand-back, and no final text). [likely] right; a single reply that takes
 * longer than 2 minutes to write would hide the worker until it lands.
 */
function liveWorkers(db: Database.Database, rootId: string, nowMs: number, signals: LiveSignals): LiveWorker[] {
  const rows = db.prepare(`
    SELECT w.id, w.name, w.started_at, ${updatedAtExpr('w')} AS updated_at FROM sessions w
    WHERE w.root_session_id = ? AND w.relationship_type = 'subagent'
      AND w.status IN ('active', 'idle') AND ${updatedAtExpr('w')} >= ?
    ORDER BY w.id
  `).all(rootId, liveThresholdIso(nowMs)) as Array<{ id: string; name: string | null; started_at: string | null; updated_at: string | null }>;

  const idleSince = new Date(nowMs - WORKER_IDLE_MS).toISOString();

  const workers: LiveWorker[] = [];
  for (const row of rows) {
    const { tools, derived } = readActivity(db, row.id, row.started_at, signals);
    if (derived.state === 'waiting') continue;
    if (derived.state === 'thinking' && (row.updated_at ?? '') < idleSince) continue;
    workers.push({
      sessionId: row.id,
      name: shortLine(row.name ?? ''),
      state: derived.state,
      stateSince: derived.stateSince,
      ...(derived.currentTool ? { currentTool: derived.currentTool } : {}),
      recentTools: tools.map(toLiveTool),
    });
  }
  return workers;
}



/**
 * Build one live agent from its stored records.
 *
 * @param db    - Open DB
 * @param row   - The live session
 * @param nowMs - Current time, for the live and rate windows
 * @param signals - The session's provider rules
 * @param pane  - Its agenthive tmux pane, if any: its start is the agent process start
 */
function buildLiveAgent(db: Database.Database, row: SessionRow, nowMs: number, signals: LiveSignals, pane?: SessionPane): LiveAgent {
  const { messages, tools, derived } = readActivity(db, row.id, row.started_at, signals);

  const skills = signals.loadedSkills(db, row.id);

  const workerAgents = liveWorkers(db, row.id, nowMs, signals);

  const lastMinute = new Date(nowMs - 60_000).toISOString();
  const outputTokensLastMinute = (db.prepare(`
    SELECT COALESCE(SUM(json_extract(token_usage_json, '$.outputTokens')), 0) AS n
    FROM messages
    WHERE session_id = ? AND timestamp >= ? AND json_valid(token_usage_json)
  `).get(row.id, lastMinute) as { n: number }).n;

  const context = db.prepare(`
    SELECT
      MAX(COALESCE(json_extract(token_usage_json, '$.inputTokens'), 0)
        + COALESCE(json_extract(token_usage_json, '$.cacheReadTokens'), 0)
        + COALESCE(json_extract(token_usage_json, '$.cacheWriteTokens'), 0)) AS max_seen,
      (SELECT MAX(timestamp) FROM messages
        WHERE session_id = ? AND role = 'system' AND content LIKE ? || '%') AS last_compaction
    FROM messages
    WHERE session_id = ? AND role = 'assistant' AND json_valid(token_usage_json)
  `).get(row.id, signals.systemMarkers.compaction, row.id) as { max_seen: number | null; last_compaction: string | null };

  const lastReply = messages.find((message) => message.role === 'assistant');
  const model = lastReply?.model || undefined;
  const contextTokens = contextTokensOf(lastReply?.token_usage_json);
  // Only a waiting agent: while it works, its last text is not its answer yet.
  const replyEnd = derived.state === 'waiting' ? readLastReply(db, row.id) : undefined;

  return {
    sessionId: row.id,
    project: row.project,
    name: row.name ?? '',
    profile: profileOfPath(row.file_path),
    model,
    branch: row.git_branch ?? undefined,
    turns: row.user_message_count,
    startedAt: row.started_at,
    updatedAt: row.updated_at,
    ...derived,
    recentTools: tools.map(toLiveTool),
    skills,
    workers: workerAgents.length,
    workerAgents,
    contextTokens,
    contextWindow: contextTokens !== undefined ? signals.contextWindowFor(model, context.max_seen ?? 0) : undefined,
    lastCompactionAt: context.last_compaction,
    outputTokensLastMinute,
    ...signals.readBackground(db, row.id, nowMs, pane?.createdAtMs || undefined),
    ...(replyEnd ? { lastReply: replyEnd } : {}),
  };
}

/**
 * The provider of the claudes in agenthive tmux panes.
 * WHY: `agenthive claude` starts Claude Code, so a pane with no transcript yet
 * is a Claude Code agent.
 */
const PANE_SOURCE: TraceSource = 'claude-code';

/**
 * The agents of the panes whose session id has no row in the DB (see paneOnlyAgents).
 *
 * WHY only with no profile filter: such a pane has no transcript, so its
 * profile is not known. The list of all profiles has it, as the sidebar uses.
 *
 * @param db         - Open DB
 * @param panes      - Session id -> pane
 * @param allProfile - True when the request has no profile filter
 * @param source     - Optional provider id of the request
 */
function newPaneAgents(
  db: Database.Database,
  panes: ReadonlyMap<string, SessionPane>,
  allProfile: boolean,
  source?: TraceSource,
): LiveAgent[] {
  if (!allProfile || panes.size === 0 || (source && source !== PANE_SOURCE)) return [];
  const ids = [...panes.keys()];
  const known = db.prepare(`SELECT id FROM sessions WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids) as Array<{ id: string }>;
  return paneOnlyAgents(panes, new Set(known.map((row) => row.id)));
}

/**
 * The agents with the work item of each loop agent (software factory).
 *
 * WHAT: an agent whose pane is in the tmux session of a work item gets that
 * item, with its plan approval as the current setting of its profile says.
 * WHY by tmux session: AgentHive names the session when it starts the loop
 * agent, before claude has a session id, and the name stays after /clear.
 *
 * @param db     - Open DB
 * @param agents - The live agents
 * @param panes  - Session id -> live pane
 */
export function withFactoryItems(db: Database.Database, agents: LiveAgent[], panes: ReadonlyMap<string, SessionPane>): LiveAgent[] {
  const items = new Map(factoryItemsOfTmux(db, [...new Set([...panes.values()].map((pane) => pane.tmuxSession))])
    .map((item) => [item.tmuxSession, item]));
  if (items.size === 0) return agents;
  const approvalOn = new Map<string, boolean>();
  const isOn = (profile: string): boolean => {
    if (!approvalOn.has(profile)) approvalOn.set(profile, automationValues(readAutomationSettings(db, profile))['approvals.afterPlan'] === true);
    return approvalOn.get(profile)!;
  };
  return agents.map((agent) => {
    const item = items.get(panes.get(agent.sessionId)?.tmuxSession ?? '');
    return item ? { ...agent, factory: factoryItemView(item, isOn(item.profile)) } : agent;
  });
}

/**
 * The live root sessions, newest first, then the panes with no transcript.
 *
 * @param db             - Open DB
 * @param nowMs          - Current time
 * @param profile        - Optional profile name
 * @param panes          - Session id -> live pane in the agenthive tmux server:
 *                         live however old their last write is
 * @param source         - Optional provider id: only its sessions (the BFF scopes by its [tool])
 * @returns The response, or 'unknown' for an unknown profile
 */
export function listLiveAgents(
  db: Database.Database,
  nowMs: number,
  profile?: string,
  panes: ReadonlyMap<string, SessionPane> = new Map(),
  source?: TraceSource,
): LiveAgentsResponse | 'unknown' {
  const paneSessionIds = [...panes.keys()];
  const filter = profileFilter(profile, 's.id');
  if (filter === 'unknown') return 'unknown';

  const recent = `${updatedAtExpr('s')} >= ?`;
  // Subagents are not bees of their own: their root session counts them.
  const where = [
    "s.status IN ('active', 'idle')",
    paneSessionIds.length ? `(${recent} OR s.id IN (${paneSessionIds.map(() => '?').join(', ')}))` : recent,
    "COALESCE(s.relationship_type, 'root') != 'subagent'",
  ];
  const params: string[] = [liveThresholdIso(nowMs), ...paneSessionIds];
  if (filter) {
    where.push(filter.sql);
    params.push(...filter.params);
  }
  if (source) {
    where.push('s.source = ?');
    params.push(source);
  }

  const rows = db.prepare(`
    SELECT s.id, s.source, s.project, s.name, s.git_branch, s.file_path, s.user_message_count, s.started_at,
      ${updatedAtExpr('s')} AS updated_at
    FROM sessions s
    WHERE ${where.join(' AND ')}
    ORDER BY updated_at DESC
  `).all(...params) as SessionRow[];

  // A pane proves the process runs; without one, an exit record ends the session at once.
  const running = rows.filter((row) => panes.has(row.id) || !signalsOf(row.source).exitedFromTail(readTailLines(row.file_path)));
  const agents = running.map((row) => buildLiveAgent(db, row, nowMs, signalsOf(row.source), panes.get(row.id)));
  return {
    agents: withFactoryItems(db, withPanes([...agents, ...newPaneAgents(db, panes, filter === null, source)], panes), panes),
    generatedAt: new Date(nowMs).toISOString(),
  };
}

/** The dialogs seen on agent panes, kept between reads (see withPaneDialogs). */
const paneDialogsSeen: PaneDialogsSeen = new Map();

/**
 * The live agents with the dialog on each pane: what the route answers, and
 * what the phase recorder logs (metrics/phase-recorder.ts).
 *
 * WHY one function for both: the permission prompts come only from the pane
 * screens, and both must see the same waits with the same start times
 * (paneDialogsSeen).
 *
 * @param db      - Open DB
 * @param nowMs   - Current time
 * @param socket  - tmux server name; no tmux gives no panes, the time rule only
 * @param profile - Optional profile name
 * @param source  - Optional provider id
 * @returns The response, or 'unknown' for an unknown profile
 */
export async function readLiveAgents(
  db: Database.Database,
  nowMs: number,
  socket: string,
  profile?: string,
  source?: TraceSource,
): Promise<LiveAgentsResponse | 'unknown'> {
  const panes = await listSessionPanes(socket);
  const result = listLiveAgents(db, nowMs, profile, panes, source);
  if (result === 'unknown') return result;
  const agents = await withPaneDialogs(
    result.agents,
    (paneId) => capturePaneScreen(socket, paneId),
    (agent, screen) => {
      const signals = signalsOfSession(db, agent.sessionId);
      // WHY the question first: a question can have a "No" choice, which the approval check also finds.
      if (signals.showsQuestionDialog(screen)) return 'question';
      return signals.showsApprovalDialog(screen) ? 'permission' : null;
    },
    paneDialogsSeen,
    result.generatedAt,
    (agent, screen) => signalsOfSession(db, agent.sessionId).readDialog(screen),
  );
  return { ...result, agents };
}

liveAgentsRoutes.get('/api/v1/live-agents', async (c) => {
  const rawSource = c.req.query('source');
  if (rawSource && !isTraceSource(rawSource)) return c.json({ error: 'Invalid source parameter' }, 400);
  const source = rawSource && isTraceSource(rawSource) ? rawSource : undefined;
  const result = await readLiveAgents(getDatabase(), Date.now(), tmuxSocketFromEnv(), c.req.query('profile') || undefined, source);
  if (result === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);
  return c.json(result);
});

/**
 * Metrics log storage: the phases of the live agents, and the times you
 * looked at a session page.
 *
 * WHAT: agent_phases gets a row when a live agent starts a new phase
 * (metrics/phase-recorder.ts); session_seen gets a row when you look at a
 * session page after its agent changed phase (api/seen.ts).
 * WHY in the DB: the metrics (how long agents waited for you, how long a
 * finished turn waited until you looked) need the history. The live agents
 * show only the present, and the browser keeps only the last look of each
 * session. A rebuild of the index keeps both tables (db/index.ts).
 *
 * @module ingest/db/metrics-log
 */

import type Database from 'better-sqlite3';
import type { WaitingReason } from '../../types/hive.js';

/** What a live agent does: it works, it waits for a reason, or it left the live agents (gone). */
export type AgentPhase = 'working' | WaitingReason | 'gone';

/** One row of agent_phases. */
export interface PhaseRow {
  sessionId: string;
  phase: AgentPhase;
  /** When the phase began */
  at: string;
  /** The agent's stateSince then: two waits of one kind have different ones */
  since: string | null;
}

/**
 * The last phase row of each session, when it is not 'gone' or went at or
 * after goneAfter.
 *
 * WHY the recent 'gone' rows too: a stop of ingest closes the open phases
 * with 'gone'. An agent that is live again after the restart then starts its
 * phase after that row, not at an older stateSince.
 *
 * @param db        - Open DB
 * @param goneAfter - ISO time: older 'gone' rows are left out
 * @returns Session id -> its last row
 */
export function readLastPhases(db: Database.Database, goneAfter: string): Map<string, PhaseRow> {
  const rows = db.prepare(`
    SELECT p.session_id, p.phase, p.at, p.since FROM agent_phases p
    JOIN (SELECT session_id, MAX(id) AS id FROM agent_phases GROUP BY session_id) last ON last.id = p.id
    WHERE p.phase != 'gone' OR p.at >= ?
  `).all(goneAfter) as Array<{ session_id: string; phase: AgentPhase; at: string; since: string | null }>;
  return new Map(rows.map((row) => [row.session_id, { sessionId: row.session_id, phase: row.phase, at: row.at, since: row.since }]));
}

/**
 * Add phase rows in one transaction.
 *
 * @param db   - Open DB
 * @param rows - The rows, in time order
 */
export function insertPhases(db: Database.Database, rows: readonly PhaseRow[]): void {
  if (rows.length === 0) return;
  const insert = db.prepare('INSERT INTO agent_phases (session_id, phase, at, since) VALUES (?, ?, ?, ?)');
  db.transaction(() => {
    for (const row of rows) insert.run(row.sessionId, row.phase, row.at, row.since);
  })();
}

/** A condition on the sessions table, alias s. */
export interface LogScope {
  sql: string;
  params: readonly string[];
}

/**
 * Every phase row of the sessions in a scope, in time order for each session.
 *
 * WHY every row, not only those of the window: an agent can be live for days
 * with no new row, and the log is small (about 40 rows a day).
 * WHY the sessions table: only it knows the profile, and a session it no
 * longer holds (deleted by retention) has no row a metric can place.
 *
 * @param db    - Open DB
 * @param scope - The sessions to read
 */
export function readPhases(db: Database.Database, scope: LogScope): PhaseRow[] {
  return db.prepare(`
    SELECT p.session_id AS sessionId, p.phase, p.at, p.since
    FROM agent_phases p JOIN sessions s ON s.id = p.session_id
    WHERE ${scope.sql} ORDER BY p.session_id, p.id
  `).all(...scope.params) as PhaseRow[];
}

/**
 * Your looks at the session pages of a scope.
 *
 * @param db    - Open DB
 * @param scope - The sessions to read
 * @returns Session id -> its looks in ms, oldest first
 */
export function readLooks(db: Database.Database, scope: LogScope): Map<string, number[]> {
  const rows = db.prepare(`
    SELECT v.session_id AS sessionId, v.at
    FROM session_seen v JOIN sessions s ON s.id = v.session_id
    WHERE ${scope.sql} ORDER BY v.session_id, v.at
  `).all(...scope.params) as Array<{ sessionId: string; at: string }>;
  const looks = new Map<string, number[]>();
  for (const row of rows) {
    const list = looks.get(row.sessionId);
    if (list) list.push(Date.parse(row.at));
    else looks.set(row.sessionId, [Date.parse(row.at)]);
  }
  return looks;
}

/**
 * Add one look at a session page.
 *
 * @param db        - Open DB
 * @param sessionId - The session
 * @param at        - ISO time of the look
 */
export function insertSeen(db: Database.Database, sessionId: string, at: string): void {
  db.prepare('INSERT INTO session_seen (session_id, at) VALUES (?, ?)').run(sessionId, at);
}

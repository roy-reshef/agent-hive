/**
 * Mission pins storage.
 *
 * WHAT: the missions you pinned on the Missions page (table mission_pins). A
 * pin is a name you gave in one profile (all the root sessions with that
 * name), or one session you did not name. Each pin also names the newest
 * session of its mission: AgentHive keeps a copy of its transcript
 * (sync/pin-copies.ts).
 * WHY in the DB, not in the browser: retention runs in ingest and must skip
 * the pinned sessions, and every tab shows the same pins. A rebuild of the
 * index keeps the table, as it keeps the notes: the files cannot make it again.
 *
 * @module ingest/db/pins
 */

import type Database from 'better-sqlite3';

/** The profile of a session file; '' when no profile root holds it. */
export type ProfileOf = (filePath: string) => string;

/** One pinned mission. */
export interface MissionPin {
  /** "<profile>\n<name>" for a name you gave; the session id for a session you did not name */
  key: string;
  profile: string;
  /** The name you gave; '' for a session you did not name */
  name: string;
  /** The newest session of the mission: its transcript has a copy */
  sessionId: string;
  /** Its transcript, so the copy can go back even when the index lost the row */
  filePath: string;
  pinnedAt: string;
}

/** The session columns a pin needs. */
interface PinSessionRow {
  id: string;
  name: string | null;
  user_named: number;
  file_path: string;
}

/** The latest activity of a session row, as retention reads it. */
const LAST_ACTIVITY = "MAX(COALESCE(file_mtime, ''), COALESCE(ended_at, ''), COALESCE(started_at, ''))";

const PIN_COLUMNS = 'pin_key AS key, profile, name, session_id AS sessionId, file_path AS filePath, pinned_at AS pinnedAt';

/**
 * The mission of a session: its key, profile and name. The same grouping as
 * the Missions API: a name you gave in one profile, else the session alone.
 *
 * @param row       - The session row
 * @param profileOf - Gives the profile of a session file
 */
export function missionOfSession(row: PinSessionRow, profileOf: ProfileOf): { key: string; profile: string; name: string } {
  const profile = profileOf(row.file_path);
  const name = row.name ?? '';
  return row.user_named && name ? { key: `${profile}\n${name}`, profile, name } : { key: row.id, profile, name: '' };
}

/** The session row of an id, or undefined when the index does not know it. */
function sessionRow(db: Database.Database, sessionId: string): PinSessionRow | undefined {
  return db.prepare('SELECT id, name, user_named, file_path FROM sessions WHERE id = ?').get(sessionId) as PinSessionRow | undefined;
}

/**
 * True when a transcript is the copied file of a pin.
 * WHY: sync indexes it however old it is, so a rebuild of the index keeps
 * the pinned mission (sync/index.ts).
 *
 * @param db       - Open DB
 * @param filePath - The transcript
 */
export function isPinnedFile(db: Database.Database, filePath: string): boolean {
  return db.prepare('SELECT 1 FROM mission_pins WHERE file_path = ?').get(filePath) !== undefined;
}

/**
 * The pins, in the order you pinned them.
 *
 * @param db - Open DB
 */
export function listPins(db: Database.Database): MissionPin[] {
  return db.prepare(`SELECT ${PIN_COLUMNS} FROM mission_pins ORDER BY pinned_at, pin_key`).all() as MissionPin[];
}

/**
 * Pin the mission of a session. A mission pinned already keeps its pin time,
 * and the pin moves to this session.
 *
 * @param db        - Open DB
 * @param sessionId - A session of the mission: the newest one, from its card
 * @param profileOf - Gives the profile of a session file
 * @param now       - Pin time (tests pass a fixed one)
 * @returns The pin; null when the index does not know the session
 */
export function pinSession(db: Database.Database, sessionId: string, profileOf: ProfileOf, now: Date = new Date()): MissionPin | null {
  const row = sessionRow(db, sessionId);
  if (!row) return null;
  const mission = missionOfSession(row, profileOf);
  db.prepare(`
    INSERT INTO mission_pins (pin_key, profile, name, session_id, file_path, pinned_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(pin_key) DO UPDATE SET session_id = excluded.session_id, file_path = excluded.file_path
  `).run(mission.key, mission.profile, mission.name, row.id, row.file_path, now.toISOString());
  return db.prepare(`SELECT ${PIN_COLUMNS} FROM mission_pins WHERE pin_key = ?`).get(mission.key) as MissionPin;
}

/**
 * Unpin the mission of a session.
 * WHY also by session id: the index may have lost the row, or an unnamed
 * pinned session got a name later; the pin then still names the session.
 *
 * @param db        - Open DB
 * @param sessionId - A session of the mission
 * @param profileOf - Gives the profile of a session file
 * @returns The pins it removed, so their copies can go too
 */
export function unpinSession(db: Database.Database, sessionId: string, profileOf: ProfileOf): MissionPin[] {
  const row = sessionRow(db, sessionId);
  const key = row ? missionOfSession(row, profileOf).key : sessionId;
  const where = 'pin_key = ? OR pin_key = ? OR session_id = ?';
  const removed = db.prepare(`SELECT ${PIN_COLUMNS} FROM mission_pins WHERE ${where}`).all(key, sessionId, sessionId) as MissionPin[];
  db.prepare(`DELETE FROM mission_pins WHERE ${where}`).run(key, sessionId, sessionId);
  return removed;
}

/**
 * The root sessions of a pinned mission in the index, the newest first.
 *
 * @param db        - Open DB
 * @param pin       - The pin
 * @param profileOf - Gives the profile of a session file
 */
export function pinSessions(db: Database.Database, pin: MissionPin, profileOf: ProfileOf): Array<{ id: string; filePath: string }> {
  if (!pin.name) {
    const row = sessionRow(db, pin.sessionId);
    return row ? [{ id: row.id, filePath: row.file_path }] : [];
  }
  const rows = db.prepare(`
    SELECT id, file_path FROM sessions
    WHERE user_named = 1 AND name = ? AND COALESCE(relationship_type, 'root') != 'subagent'
    ORDER BY ${LAST_ACTIVITY} DESC, id
  `).all(pin.name) as Array<{ id: string; file_path: string }>;
  return rows.filter((row) => profileOf(row.file_path) === pin.profile).map((row) => ({ id: row.id, filePath: row.file_path }));
}

/**
 * Every session of the pinned missions: retention skips their groups, and the
 * Missions page lists them however old they are.
 *
 * @param db        - Open DB
 * @param profileOf - Gives the profile of a session file
 * @param pins      - The pins (default: all)
 */
export function pinnedSessionIds(db: Database.Database, profileOf: ProfileOf, pins: readonly MissionPin[] = listPins(db)): Set<string> {
  const ids = new Set<string>();
  for (const pin of pins) {
    ids.add(pin.sessionId);
    for (const session of pinSessions(db, pin, profileOf)) ids.add(session.id);
  }
  return ids;
}

/**
 * Move each pin to the newest session of its mission (after /clear the
 * mission goes on in a new session). A pin whose mission has no session in
 * the index keeps its session.
 *
 * @param db        - Open DB
 * @param profileOf - Gives the profile of a session file
 * @returns The pins after the move
 */
export function movePinsToNewest(db: Database.Database, profileOf: ProfileOf): MissionPin[] {
  const update = db.prepare('UPDATE mission_pins SET session_id = ?, file_path = ? WHERE pin_key = ?');
  return listPins(db).map((pin) => {
    const newest = pinSessions(db, pin, profileOf)[0];
    if (!newest || newest.id === pin.sessionId) return pin;
    update.run(newest.id, newest.filePath, pin.key);
    return { ...pin, sessionId: newest.id, filePath: newest.filePath };
  });
}

import Database from 'better-sqlite3';
import { afterAll, describe, expect, it } from 'vitest';
import { findScopedSession } from './session-scope';

const db = new Database(':memory:');
db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL); INSERT INTO sessions VALUES ('s1', 'claude-code');");
afterAll(() => db.close());

describe('findScopedSession', () => {
  it('finds a session of the named source, or of any source when none is named', () => {
    expect(findScopedSession(db, 's1', 'claude-code')).toEqual({ id: 's1', source: 'claude-code' });
    expect(findScopedSession(db, 's1', undefined)).toEqual({ id: 's1', source: 'claude-code' });
  });

  it('hides a session of another source and an unknown session', () => {
    expect(findScopedSession(db, 's1', 'other-tool')).toBeUndefined();
    expect(findScopedSession(db, 'nope', undefined)).toBeUndefined();
  });
});

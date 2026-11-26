/**
 * Mission pins routes tests
 *
 * WHY: the pin button changes what retention deletes. The routes must refuse
 * a bad id, an unknown session and a session of another provider, copy the
 * transcript at once, and remove the copy on unpin.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { listPins } from '../db/pins.js';
import { createPinsRoutes } from './pins.js';

const ID = '11111111-2222-4333-8444-555555555555';
let work: string;
// WHY in the temp dir itself: openDatabase makes the folder of the DB file without waiting.
const dbPath = join(tmpdir(), `pins-api-${randomUUID()}.db`);

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'pins-api-'));
  openDatabase({ path: dbPath });
  initSchema();
  writeFileSync(join(work, `${ID}.jsonl`), '{}\n');
  getDatabase().prepare(`INSERT INTO sessions (id, source, project, name, user_named, status, file_path)
    VALUES (?, 'claude-code', 'p', 'app', 1, 'idle', ?)`).run(ID, join(work, `${ID}.jsonl`));
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  rmSync(work, { recursive: true, force: true });
});

const app = () => createPinsRoutes({ copiesDir: () => join(work, 'pinned'), profileOf: () => 'personal' });
const send = (method: 'PUT' | 'DELETE', id: string, query = '') => app().request(`/api/v1/sessions/${id}/pin${query}`, { method });

describe('pin routes', () => {
  it('pins with a copy of the transcript, and unpins with the copy removed', async () => {
    expect(await (await send('PUT', ID, '?source=claude-code')).json()).toEqual({ pinned: true });
    expect(listPins(getDatabase())).toHaveLength(1);
    expect(existsSync(join(work, 'pinned', ID, `${ID}.jsonl`))).toBe(true);

    expect(await (await send('DELETE', ID, '?source=claude-code')).json()).toEqual({ pinned: false });
    expect(listPins(getDatabase())).toEqual([]);
    expect(existsSync(join(work, 'pinned', ID))).toBe(false);
  });

  it('refuses a bad id, an unknown session and a session of another provider', async () => {
    expect((await send('PUT', 'bad id')).status).toBe(400);
    expect((await send('PUT', '99999999-2222-4333-8444-555555555555')).status).toBe(404);
    expect((await send('PUT', ID, '?source=other')).status).toBe(404);
    expect((await send('DELETE', ID, '?source=other')).status).toBe(404);
    expect(listPins(getDatabase())).toEqual([]);
  });
});

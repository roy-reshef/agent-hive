/**
 * Transcript copies of pinned missions tests
 *
 * WHY: Claude Code deletes old transcripts. The copy is the only way to
 * resume a pinned mission after that, so it must follow a changed transcript,
 * put a deleted one back with its old file time, and remove only the copies
 * that no pin names.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { pinSession } from '../db/pins.js';
import { keepPinCopy, pinCopiesDir, removePinCopy, syncPinCopies } from './pin-copies.js';

const ID = '11111111-2222-4333-8444-555555555555';
let work: string;
let copies: string;
let transcript: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'pin-copies-'));
  copies = join(work, 'pinned');
  mkdirSync(join(work, 'projects', '-w-app', ID, 'subagents'), { recursive: true });
  transcript = join(work, 'projects', '-w-app', `${ID}.jsonl`);
  writeFileSync(transcript, '{"a":1}\n');
  writeFileSync(join(work, 'projects', '-w-app', ID, 'subagents', 'agent-1.jsonl'), 'sub\n');
  utimesSync(transcript, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-01T00:00:00Z'));
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('keepPinCopy', () => {
  it('copies a transcript with its session folder, then only when it changed', () => {
    expect(keepPinCopy(copies, ID, transcript)).toBe('copied');
    expect(readFileSync(join(copies, ID, `${ID}.jsonl`), 'utf8')).toBe('{"a":1}\n');
    expect(existsSync(join(copies, ID, 'session', 'subagents', 'agent-1.jsonl'))).toBe(true);
    expect(keepPinCopy(copies, ID, transcript)).toBe('unchanged');
    writeFileSync(transcript, '{"a":1}\n{"b":2}\n');
    expect(keepPinCopy(copies, ID, transcript)).toBe('copied');
  });

  it('puts a deleted transcript and its folder back with the old file time', () => {
    keepPinCopy(copies, ID, transcript);
    const before = statSync(transcript).mtimeMs;
    rmSync(transcript);
    rmSync(join(work, 'projects', '-w-app', ID), { recursive: true });

    expect(keepPinCopy(copies, ID, transcript)).toBe('restored');
    expect(readFileSync(transcript, 'utf8')).toBe('{"a":1}\n');
    expect(statSync(transcript).mtimeMs).toBe(before);
    expect(existsSync(join(work, 'projects', '-w-app', ID, 'subagents', 'agent-1.jsonl'))).toBe(true);
  });

  it('is missing when there is neither a file nor a copy, and refuses an id that is no session id', () => {
    rmSync(transcript);
    expect(keepPinCopy(copies, ID, transcript)).toBe('missing');
    expect(keepPinCopy(copies, '../escape', transcript)).toBe('missing');
    removePinCopy(copies, '../escape');
    expect(existsSync(work)).toBe(true);
  });
});

describe('syncPinCopies', () => {
  // WHY in the temp dir itself: openDatabase makes the folder of the DB file without waiting.
  const dbPath = join(tmpdir(), `pin-copies-${randomUUID()}.db`);

  beforeEach(() => {
    openDatabase({ path: dbPath });
    initSchema();
    getDatabase().prepare(`INSERT INTO sessions (id, source, project, name, user_named, status, file_path)
      VALUES (?, 'claude-code', 'p', 'app', 1, 'idle', ?)`).run(ID, transcript);
  });

  afterEach(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  it('copies the pinned transcripts and removes the copies that no pin names', () => {
    const stale = join(copies, '99999999-2222-4333-8444-555555555555');
    mkdirSync(stale, { recursive: true });
    pinSession(getDatabase(), ID, () => 'personal');

    expect(syncPinCopies(getDatabase(), copies, () => 'personal')).toEqual({ copied: 1, restored: 0 });
    expect(existsSync(join(copies, ID, `${ID}.jsonl`))).toBe(true);
    expect(existsSync(stale)).toBe(false);
  });

  it('keeps the copies next to the DB file', () => {
    expect(pinCopiesDir('/home/me/.agenthive/ingest.db')).toBe('/home/me/.agenthive/pinned');
  });
});

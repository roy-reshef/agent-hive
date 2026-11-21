/**
 * Tests for continuing a session without a terminal (ingest/terminal/continue.ts).
 *
 * WHY: resume must run only where claude finds the transcript and only when
 * no other claude writes to it; a new claude must start in the session's
 * folder with its profile, or not at all.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { planContinue, projectDirName, readHeadLines, startFolder, type ContinueFacts } from './continue';

const ID = '11a32a84-08c7-4a66-8789-da26afe3fd2e';
const FILE = `/h/.claude-personal/projects/-w-app/${ID}.jsonl`;
const LIVE_SINCE = '2026-11-20T10:00:00.000Z';
const line = (record: object) => JSON.stringify(record);

/** A session that started in /w/app, moved to /w/app/sub, and exited an hour before the live window. */
function facts(overrides: Partial<ContinueFacts> = {}): ContinueFacts {
  return {
    sessionId: ID,
    row: { cwd: '/w/app/sub', filePath: FILE, updatedAt: '2026-11-20T09:00:00.000Z' },
    configDir: '/h/.claude-personal',
    headLines: [line({ type: 'summary' }), line({ type: 'user', cwd: '/w/app' }), line({ type: 'user', cwd: '/w/app/sub' })],
    exited: true,
    liveSinceIso: LIVE_SINCE,
    ...overrides,
  };
}

const allDirs = () => true;
const fixed = () => 'ab12';

describe('projectDirName', () => {
  it('names folders as claude does', () => {
    expect(projectDirName('/home/me/dev/agent-hive')).toBe('-home-me-dev-agent-hive');
    expect(projectDirName('/tmp/claude-1000/-home-me/x.y')).toBe('-tmp-claude-1000--home-me-x-y');
  });
});

describe('startFolder', () => {
  it('takes the first cwd whose name is the transcript folder, and skips cut or other lines', () => {
    const lines = ['{"cut', line({ cwd: '/w/app/sub' }), line({ cwd: 'relative' }), line({ cwd: '/w/app' })];
    expect(startFolder(lines, FILE)).toBe('/w/app');
  });
  it('is null when no cwd matches', () => {
    expect(startFolder([line({ cwd: '/elsewhere' })], FILE)).toBeNull();
  });
});

describe('readHeadLines', () => {
  let dir = '';
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('reads the first lines, and is null for a missing file', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'continue-'));
    const file = path.join(dir, 't.jsonl');
    writeFileSync(file, `${line({ cwd: '/w' })}\n\n${line({ type: 'user' })}\n`);
    expect(readHeadLines(file)).toEqual([line({ cwd: '/w' }), line({ type: 'user' })]);
    expect(readHeadLines(file, 5)).toEqual(['{"cwd']);
    expect(readHeadLines(path.join(dir, 'gone.jsonl'))).toBeNull();
  });
});

describe('planContinue', () => {
  it('resumes in the start folder with the profile of the transcript', () => {
    expect(planContinue(facts(), allDirs, fixed)).toEqual({
      name: 'claude-app-ab12',
      cwd: '/w/app',
      configDir: '/h/.claude-personal',
      resumeBlocked: null,
    });
  });

  it('refuses an unknown session, a session no profile holds, and a session without a folder', () => {
    expect(planContinue(facts({ row: undefined }), allDirs)).toEqual({ error: 'Unknown session', status: 404 });
    expect(planContinue(facts({ configDir: null }), allDirs)).toMatchObject({ status: 409 });
    expect(planContinue(facts(), () => false)).toEqual({
      error: 'The session folder no longer exists: /w/app',
      status: 409,
    });
  });

  it('starts new in the last folder when the start folder is gone', () => {
    const plan = planContinue(facts(), (dir) => dir === '/w/app/sub', fixed);
    expect(plan).toMatchObject({ cwd: '/w/app/sub', resumeBlocked: 'The start folder /w/app no longer exists.' });
  });

  it('starts new when the transcript is gone or its start folder is not known', () => {
    expect(planContinue(facts({ headLines: null }), allDirs)).toMatchObject({
      cwd: '/w/app/sub',
      resumeBlocked: 'The transcript file of the session is gone.',
    });
    expect(planContinue(facts({ headLines: [line({ cwd: '/elsewhere' })] }), allDirs)).toMatchObject({
      cwd: '/w/app/sub',
      resumeBlocked: 'The start folder of the session is not known.',
    });
  });

  it('does not resume a session that looks live, but does after its exit record', () => {
    const recent = { cwd: '/w/app', filePath: FILE, updatedAt: '2026-11-20T10:05:00.000Z' };
    expect(planContinue(facts({ row: recent, exited: false }), allDirs)).toMatchObject({
      resumeBlocked: 'The session looks live in another terminal.',
    });
    expect(planContinue(facts({ row: recent, exited: true }), allDirs)).toMatchObject({ resumeBlocked: null });
  });

  it('does not resume an id that is not a claude session id', () => {
    expect(planContinue(facts({ sessionId: 'claude-agent:x' }), allDirs)).toMatchObject({
      resumeBlocked: 'Only a main claude session can be resumed.',
    });
    expect(planContinue(facts({ sessionId: '-rf' }), allDirs)).toMatchObject({
      resumeBlocked: 'Only a main claude session can be resumed.',
    });
  });
});

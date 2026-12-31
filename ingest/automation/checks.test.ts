/**
 * Checks tests
 *
 * WHY: the exit code of a check decides if the code critic starts. A check
 * that fails or runs too long must count as failed, the loop agent must get
 * the end of its output, and a real command must run in its worktree, with
 * no control token in its env.
 */

import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CHECK_TAIL_CHARS, checksReport, commandRunner, runChecks, tailOf, type RunCommand } from './checks.js';

describe('tailOf', () => {
  it('keeps a short output, and cuts a long one at the start of a line', () => {
    expect(tailOf('ok\n')).toBe('ok');
    expect(tailOf('line one\nline two\nline three', 14)).toBe('line three');
    expect(tailOf('x'.repeat(CHECK_TAIL_CHARS + 10))).toHaveLength(CHECK_TAIL_CHARS);
  });
});

describe('runChecks and checksReport', () => {
  it('runs each check in its worktree, and reports only the failed ones', async () => {
    const run: RunCommand = async (command, cwd) => (command === 'make check'
      ? { exitCode: 0, output: `ok in ${cwd}`, timedOut: false }
      : { exitCode: 1, output: 'FAIL a.test.ts', timedOut: false });
    const results = await runChecks([
      { path: 'app', command: 'make check', worktree: '/f/app' },
      { path: 'api', command: 'pnpm test', worktree: '/f/api' },
    ], run, 60_000);
    expect(results.map((result) => result.ok)).toEqual([true, false]);
    expect(checksReport(results, 60_000)).toBe('### api: pnpm test (exit 1)\n\nFAIL a.test.ts');
  });

  it('counts a check that ran too long as failed', async () => {
    const results = await runChecks([{ path: 'app', command: 'x', worktree: '/f' }], async () => ({ exitCode: null, output: '', timedOut: true }), 120_000);
    expect(results[0].ok).toBe(false);
    expect(checksReport(results, 120_000)).toBe('### app: x (stopped after 2 minutes)\n\n(no output)');
  });
});

describe('commandRunner', () => {
  it('runs bash in the folder with the given env, and stops a command at its time limit', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'checks-'));
    try {
      // The cast: Next's types make NODE_ENV a required key (as in terminal/shell.ts).
      const env = {} as NodeJS.ProcessEnv;
      env.PATH = process.env.PATH;
      env.ONLY = 'this';
      const run = commandRunner(env);
      const done = await run('pwd; echo "$ONLY-$AGENTHIVE_CONTROL_TOKEN"; exit 3', dir, 5_000);
      expect(done).toEqual({ exitCode: 3, output: `${dir}\nthis-\n`, timedOut: false });
      const slow = await run('sleep 5', dir, 200);
      expect(slow.timedOut).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

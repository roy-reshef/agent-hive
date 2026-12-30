/**
 * Agent runner tests, with a fake claude
 *
 * WHY: the runner must give the prompt on stdin, read the answer and the
 * cost, give claude's own reason when a run fails, and end a run that passes
 * its time limit together with the commands it started.
 */

import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { readRunResult, startAgentRun } from './runner.js';

const dir = mkdtempSync(path.join(os.tmpdir(), 'agenthive-runner-'));
const fake = path.join(dir, 'claude');
const childPidFile = path.join(dir, 'child.pid');
writeFileSync(fake, `#!/usr/bin/env node
const { spawn } = require('child_process');
const fs = require('fs');
let input = '';
process.stdin.on('data', (chunk) => { input += chunk; });
process.stdin.on('end', () => {
  const mode = process.env.FAKE_MODE;
  if (mode === 'ok') {
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.02,
      structured_output: { prompt: input, args: process.argv.slice(2), cwd: process.cwd() } }));
  } else if (mode === 'budget') {
    console.log(JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.5, errors: ['Reached maximum budget ($0.5)'] }));
    process.exit(1);
  } else if (mode === 'crash') {
    process.stderr.write('boom');
    process.exit(2);
  } else {
    const child = spawn('sleep', ['30'], { stdio: 'ignore' });
    fs.writeFileSync(process.env.CHILD_PID_FILE, String(child.pid));
    setTimeout(() => {}, 30000);
  }
});
`);
chmodSync(fake, 0o755);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Start the fake with a mode. */
function run(mode: string, timeoutMs = 20_000) {
  return startAgentRun({
    command: fake,
    args: ['-p', '--session-id', 'abc'],
    prompt: 'Plan the item.',
    cwd: dir,
    env: { ...process.env, FAKE_MODE: mode, CHILD_PID_FILE: childPidFile },
    timeoutMs,
  });
}

/** True while a process runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('startAgentRun', () => {
  it('gives the prompt on stdin and the arguments, in the folder, and reads the answer and the cost', async () => {
    const result = await run('ok').done;
    expect(result).toEqual({ ok: true, costUsd: 0.02, answer: { prompt: 'Plan the item.', args: ['-p', '--session-id', 'abc'], cwd: dir } });
  });

  it("gives claude's own reason when it stops at the cost cap", async () => {
    expect(await run('budget').done).toEqual({ ok: false, error: 'Reached maximum budget ($0.5)', costUsd: 0.5 });
  });

  it('gives the exit code and stderr when there is no result', async () => {
    expect(await run('crash').done).toEqual({ ok: false, error: 'claude ended with exit code 2 and no result: boom', costUsd: null });
  });

  it('says when claude is not there', async () => {
    const result = await startAgentRun({ command: path.join(dir, 'nothing'), args: [], prompt: '', cwd: dir, env: process.env, timeoutMs: 5_000 }).done;
    expect(result).toEqual({ ok: false, error: 'claude was not found on PATH', costUsd: null });
  });

  it('ends a run that passes its time limit, with the commands it started', async () => {
    rmSync(childPidFile, { force: true });
    const result = await run('sleep', 1_500).done;
    expect(result).toEqual({ ok: false, error: 'Stopped: the run took longer than 1 min', costUsd: null });
    expect(existsSync(childPidFile)).toBe(true);
    const pid = Number(readFileSync(childPidFile, 'utf8'));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(alive(pid)).toBe(false);
  });

  it('ends a run on stop', async () => {
    const running = run('sleep');
    setTimeout(() => running.stop(), 500);
    expect(await running.done).toEqual({ ok: false, error: 'Stopped', costUsd: null });
  });
});

describe('readRunResult', () => {
  it('refuses a result with no answer', () => {
    const stdout = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.1 });
    expect(readRunResult(stdout, 0, '')).toEqual({ ok: false, error: 'The answer does not match its format', costUsd: 0.1 });
  });

  it('reads the last JSON line, after other lines', () => {
    const stdout = `warning: something\n${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, structured_output: { plan: 'x' } })}\n`;
    expect(readRunResult(stdout, 0, '')).toEqual({ ok: true, answer: { plan: 'x' }, costUsd: 0 });
  });
});

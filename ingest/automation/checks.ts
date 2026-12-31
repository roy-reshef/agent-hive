/**
 * The checks of a work item: the command of each repository that AgentHive
 * runs after the coder.
 *
 * WHAT: before the code critic starts, AgentHive runs the check command of
 * each repository of the plan in its worktree, all at once, each with a time
 * limit, and keeps the end of the output of each one that fails. The gate
 * sends a failure back to the loop agent, which gives it to the coder.
 * WHY AgentHive and not an agent: an agent can say that the tests pass when
 * they do not; the exit code cannot.
 * WHY all at once: the gate hook has one time limit for the whole call.
 * WHY a clean env and a process group: the commands come from the
 * repositories, so they must not see the control token of AgentHive, and a
 * check that runs too long must stop with all the processes it started.
 *
 * @module ingest/automation/checks
 */

import { spawn } from 'child_process';

/** One check to run. */
export interface CheckRun {
  /** The repository, as in the plan */
  path: string;
  command: string;
  /** Its worktree, where the command runs */
  worktree: string;
}

/** What one check did. */
export interface CheckResult {
  path: string;
  command: string;
  ok: boolean;
  /** The exit code; null when it was stopped */
  exitCode: number | null;
  timedOut: boolean;
  /** The end of its output */
  tail: string;
}

/** Runs one command in a folder; never rejects. */
export type RunCommand = (command: string, cwd: string, timeoutMs: number) => Promise<{ exitCode: number | null; output: string; timedOut: boolean }>;

/**
 * Longest time limit of a check. WHY a fixed top: the gate hook of a loop
 * agent gets its own time limit when the loop agent starts, and it must be
 * longer than a check (see loop-agent.ts loopSettings).
 */
export const CHECK_TIMEOUT_MAX_MINUTES = 30;

/** How much of the output of a failed check the loop agent gets. */
export const CHECK_TAIL_CHARS = 3_000;

/** How much output AgentHive keeps of a running check. */
const OUTPUT_KEEP_CHARS = 64_000;

/**
 * The end of an output, from the start of a line.
 *
 * @param output - The whole output
 * @param max    - Most characters
 */
export function tailOf(output: string, max: number = CHECK_TAIL_CHARS): string {
  const text = output.trimEnd();
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const line = cut.indexOf('\n');
  return line === -1 ? cut : cut.slice(line + 1);
}

/**
 * Run the checks of an item, all at once.
 *
 * @param runs      - The checks and their worktrees
 * @param run       - Runs one command
 * @param timeoutMs - Time limit of each check
 */
export async function runChecks(runs: readonly CheckRun[], run: RunCommand, timeoutMs: number): Promise<CheckResult[]> {
  return Promise.all(runs.map(async (check) => {
    const done = await run(check.command, check.worktree, timeoutMs);
    return {
      path: check.path,
      command: check.command,
      ok: done.exitCode === 0 && !done.timedOut,
      exitCode: done.exitCode,
      timedOut: done.timedOut,
      tail: tailOf(done.output),
    };
  }));
}

/**
 * The failed checks in words, for the loop agent and the coder.
 *
 * @param results   - What the checks did
 * @param timeoutMs - Time limit of each check
 */
export function checksReport(results: readonly CheckResult[], timeoutMs: number): string {
  return results.filter((result) => !result.ok).map((result) => {
    const how = result.timedOut ? `stopped after ${Math.round(timeoutMs / 60_000)} minutes` : `exit ${result.exitCode}`;
    return `### ${result.path}: ${result.command} (${how})\n\n${result.tail || '(no output)'}`;
  }).join('\n\n');
}

/**
 * The runner of a real ingest: bash -c in its own process group, with the
 * clean env of a session shell.
 *
 * @param env - The env of the checks (see terminal/shell.ts shellEnv)
 */
export function commandRunner(env: NodeJS.ProcessEnv): RunCommand {
  return (command, cwd, timeoutMs) => new Promise((resolve) => {
    let output = '';
    let timedOut = false;
    const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-OUTPUT_KEEP_CHARS); };
    const child = spawn('bash', ['-c', command], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-(child.pid ?? 0), 'SIGKILL'); } catch { /* it ended */ }
    }, timeoutMs);
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: null, output: `${output}\n${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, output, timedOut });
    });
  });
}

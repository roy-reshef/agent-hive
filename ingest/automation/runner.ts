/**
 * Agent runner: one headless claude run of a software factory agent.
 *
 * WHAT: starts claude with the arguments of run-args.ts in a folder, with the
 * profile's clean env, writes the prompt to its stdin, and reads the JSON
 * result: the answer that matches the agent's schema, and the cost. A run
 * that passes its time limit, or that you stop, ends with its child
 * processes.
 * WHY the prompt on stdin: a prompt with the work item can be long, and an
 * argument shows in the process list.
 * WHY a process group: claude runs the commands of its Bash tool as child
 * processes, and a kill of claude alone leaves them running.
 *
 * @module ingest/automation/runner
 */

import { spawn } from 'child_process';

/** What one run needs. */
export interface AgentRunSpec {
  /** The claude command; a fake in tests */
  command?: string;
  args: string[];
  /** Goes to stdin */
  prompt: string;
  cwd: string;
  /** The clean env of the profile (terminal/shell.ts shellEnv) */
  env: NodeJS.ProcessEnv;
  /** The run stops after this time */
  timeoutMs: number;
}

/** The end of one run. */
export type AgentRunResult =
  | { ok: true; answer: Record<string, unknown>; costUsd: number | null }
  | { ok: false; error: string; costUsd: number | null };

/** A run that goes on. */
export interface AgentRun {
  done: Promise<AgentRunResult>;
  /** End the run now; done then ends with the error "Stopped" */
  stop(): void;
}

/** The fields of claude's JSON result that the runner reads. */
interface ClaudeResult {
  type?: unknown;
  subtype?: unknown;
  is_error?: unknown;
  result?: unknown;
  errors?: unknown;
  total_cost_usd?: unknown;
  structured_output?: unknown;
}

/** Most output kept from one run; the JSON result is far smaller. */
const STDOUT_MAX_CHARS = 5_000_000;
const STDERR_MAX_CHARS = 100_000;
/** Time between SIGTERM and SIGKILL. */
const KILL_GRACE_MS = 10_000;

/**
 * The last lines of stderr, for an error message.
 *
 * @param stderr - What claude wrote to stderr
 */
function stderrTail(stderr: string): string {
  const tail = stderr.trim().slice(-500);
  return tail ? `: ${tail}` : '';
}

/**
 * The result of a run from claude's output.
 *
 * WHAT: the answer of a run that ended well. Else the reason: claude's errors
 * (such as the cost cap), the type of the error, or the exit code and stderr
 * when there is no JSON result.
 *
 * @param stdout   - What claude wrote to stdout (--output-format json)
 * @param exitCode - Its exit code
 * @param stderr   - What it wrote to stderr
 */
export function readRunResult(stdout: string, exitCode: number | null, stderr: string): AgentRunResult {
  const line = stdout.trim().split('\n').reverse().find((each) => each.startsWith('{'));
  let json: ClaudeResult | null = null;
  try {
    json = line ? (JSON.parse(line) as ClaudeResult) : null;
  } catch {
    json = null;
  }
  if (!json || json.type !== 'result') {
    return { ok: false, error: `claude ended with exit code ${exitCode} and no result${stderrTail(stderr)}`, costUsd: null };
  }
  const costUsd = typeof json.total_cost_usd === 'number' ? json.total_cost_usd : null;
  if (json.is_error === true || json.subtype !== 'success') {
    const errors = Array.isArray(json.errors) ? json.errors.filter((each): each is string => typeof each === 'string') : [];
    const reason = errors.join('; ') || (typeof json.result === 'string' && json.result) || String(json.subtype ?? 'error');
    return { ok: false, error: reason, costUsd };
  }
  const answer = json.structured_output;
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    return { ok: false, error: 'The answer does not match its format', costUsd };
  }
  return { ok: true, answer: answer as Record<string, unknown>, costUsd };
}

/**
 * Start one run.
 *
 * @param spec - The command, the prompt, the folder, the env and the time limit
 */
export function startAgentRun(spec: AgentRunSpec): AgentRun {
  const child = spawn(spec.command ?? 'claude', spec.args, {
    cwd: spec.cwd,
    env: spec.env,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stopReason: string | null = null;
  let killTimer: NodeJS.Timeout | null = null;

  const signal = (name: NodeJS.Signals): void => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, name);
    } catch {
      // The group is gone already.
    }
  };
  const stopWith = (reason: string): void => {
    if (stopReason) return;
    stopReason = reason;
    signal('SIGTERM');
    killTimer = setTimeout(() => signal('SIGKILL'), KILL_GRACE_MS);
    killTimer.unref();
  };

  const done = new Promise<AgentRunResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < STDOUT_MAX_CHARS) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < STDERR_MAX_CHARS) stderr += chunk;
    });
    // claude can end before it reads the prompt; that is not an error of its own.
    child.stdin.on('error', () => {});
    child.stdin.end(spec.prompt);

    const minutes = Math.max(1, Math.round(spec.timeoutMs / 60_000));
    const timer = setTimeout(() => stopWith(`Stopped: the run took longer than ${minutes} min`), spec.timeoutMs);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({ ok: false, error: error.code === 'ENOENT' ? 'claude was not found on PATH' : `claude did not start: ${error.message}`, costUsd: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve(stopReason ? { ok: false, error: stopReason, costUsd: null } : readRunResult(stdout, code, stderr));
    });
  });

  return { done, stop: () => stopWith('Stopped') };
}

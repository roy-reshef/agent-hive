/**
 * End a session: stop the claude of a tagged pane, and the session's shell.
 *
 * WHAT: presses Escape in the claude pane (closes a dialog, stops a turn),
 * types /exit and Enter, and waits until its tmux session closes. If it
 * still runs after the grace time, it kills the tmux session. Then it kills
 * the session's shell (shell-<id>) when one runs.
 * WHY /exit first: claude then exits as when you type it, and writes its exit
 * record, so the Hive drops the session at once. The pane runs claude with
 * exec, so the pane and its tmux session close with it, and the sidebar icon
 * goes away.
 *
 * @module ingest/terminal/end
 */

/** How long claude gets to exit by itself before the kill. */
export const END_GRACE_MS = 5_000;
/** How often the wait checks the tmux session. */
const END_POLL_MS = 250;

/** What endAgentSession needs; fakes in tests. */
export interface EndDeps {
  /** tmux server name (tmux -L) */
  socket: string;
  /** Runs tmux; rejects on a non-zero exit */
  run: (file: string, args: string[]) => Promise<{ stdout: string }>;
  /** Waits ms milliseconds */
  sleep: (ms: number) => Promise<void>;
}

/** The claude pane and the shell of one session. */
export interface EndTarget {
  /** The claude pane, such as %3 */
  paneId: string;
  /** Its tmux session */
  tmuxSession: string;
  /** The session's shell tmux session (shell-<id>); it may not run */
  shellSession: string;
}

/**
 * True when the tmux session runs.
 *
 * @param name - tmux session name
 * @param deps - tmux
 */
async function running(name: string, deps: EndDeps): Promise<boolean> {
  return deps.run('tmux', ['-L', deps.socket, 'has-session', '-t', `=${name}`]).then(() => true, () => false);
}

/**
 * End the claude of a session and its shell.
 *
 * @param target - Its pane, tmux session and shell session
 * @param deps   - tmux and a clock
 * @returns forced: true when claude did not exit by itself and was killed
 */
export async function endAgentSession(target: EndTarget, deps: EndDeps): Promise<{ forced: boolean }> {
  const keys = (...args: string[]) => deps.run('tmux', ['-L', deps.socket, 'send-keys', '-t', target.paneId, ...args]);
  try {
    await keys('Escape');
    await deps.sleep(300);
    await keys('-l', '/exit');
    await deps.sleep(200);
    await keys('Enter');
  } catch {
    // The pane closed already; the checks below see that.
  }

  let forced = false;
  for (let waited = 0; await running(target.tmuxSession, deps); waited += END_POLL_MS) {
    if (waited >= END_GRACE_MS) {
      await deps.run('tmux', ['-L', deps.socket, 'kill-session', '-t', `=${target.tmuxSession}`]).catch(() => undefined);
      forced = true;
      break;
    }
    await deps.sleep(END_POLL_MS);
  }

  await deps.run('tmux', ['-L', deps.socket, 'kill-session', '-t', `=${target.shellSession}`]).catch(() => undefined);
  return { forced };
}

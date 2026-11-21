/**
 * End session tests.
 *
 * WHY: ending stops a process on the user's machine. claude must get the
 * chance to exit by itself (/exit, so it writes its exit record), be killed
 * only after the grace time, and the session's shell must end too.
 */

import { describe, expect, it } from 'vitest';
import { END_GRACE_MS, endAgentSession, type EndDeps } from './end.js';

const TARGET = { paneId: '%3', tmuxSession: 'claude-app-ab12', shellSession: 'shell-s-1' };

/**
 * A fake tmux whose claude session exits after `exitsAfterMs` (never when
 * null), and a clock that the sleeps move on.
 */
function fakeTmux(exitsAfterMs: number | null) {
  let now = 0;
  const calls: string[][] = [];
  const deps: EndDeps = {
    socket: 'agenthive',
    run: async (_file, args) => {
      calls.push(args.slice(2));
      if (args[2] === 'has-session' && args[4] === '=claude-app-ab12') {
        if (exitsAfterMs !== null && now >= exitsAfterMs) throw new Error('no session');
      }
      return { stdout: '' };
    },
    sleep: async (ms) => { now += ms; },
  };
  return { deps, calls };
}

describe('endAgentSession', () => {
  it('types Escape and /exit, waits for claude to exit, then ends the shell', async () => {
    const { deps, calls } = fakeTmux(1_000);
    expect(await endAgentSession(TARGET, deps)).toEqual({ forced: false });
    expect(calls.slice(0, 3)).toEqual([
      ['send-keys', '-t', '%3', 'Escape'],
      ['send-keys', '-t', '%3', '-l', '/exit'],
      ['send-keys', '-t', '%3', 'Enter'],
    ]);
    expect(calls.some((args) => args[0] === 'kill-session' && args[2] === '=claude-app-ab12')).toBe(false);
    expect(calls[calls.length - 1]).toEqual(['kill-session', '-t', '=shell-s-1']);
  });

  it('kills the tmux session when claude does not exit in the grace time', async () => {
    const { deps, calls } = fakeTmux(null);
    expect(await endAgentSession(TARGET, deps)).toEqual({ forced: true });
    expect(calls).toContainEqual(['kill-session', '-t', '=claude-app-ab12']);
    expect(calls[calls.length - 1]).toEqual(['kill-session', '-t', '=shell-s-1']);
  });

  it('does not wait longer than the grace time and a poll', async () => {
    const { deps } = fakeTmux(null);
    let slept = 0;
    const sleep = deps.sleep;
    deps.sleep = async (ms) => { slept += ms; await sleep(ms); };
    await endAgentSession(TARGET, deps);
    expect(slept).toBeLessThanOrEqual(END_GRACE_MS + 500 + 250);
  });
});

/**
 * Terminal control building blocks: settings, token check, tmux lookup, hub.
 *
 * WHY: these decide who may type into an agent and which pane a session
 * maps to. A wrong answer types into the wrong agent or lets a stranger in.
 */

import { describe, expect, it, vi } from 'vitest';
import { controlTokenFromEnv, tmuxSocketFromEnv, tokenMatches } from './control.js';
import {
  attachArgs,
  capturePaneScreen,
  killTmuxSession,
  listNewShells,
  listSessionPanes,
  movedSessionPane,
  parsePaneList,
  parseShellList,
  PANE_LIST_FORMAT,
  SHELL_LIST_FORMAT,
  tmuxEnv,
  tmuxSessionExists,
} from './tmux.js';
import { createTerminalHub, type PtyLike } from './hub.js';

const TOKEN = '0123456789abcdef0123456789abcdef';

/** A test env. The cast: Next's types make NODE_ENV a required key. */
const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

describe('controlTokenFromEnv', () => {
  it('returns the token when it is long enough', () => {
    expect(controlTokenFromEnv(env({ AGENTHIVE_CONTROL_TOKEN: TOKEN }))).toBe(TOKEN);
  });
  it('is off without a token or with a short one', () => {
    expect(controlTokenFromEnv(env({}))).toBeNull();
    expect(controlTokenFromEnv(env({ AGENTHIVE_CONTROL_TOKEN: 'short' }))).toBeNull();
    expect(controlTokenFromEnv(env({ AGENTHIVE_CONTROL_TOKEN: '   ' }))).toBeNull();
  });
});

describe('tmuxSocketFromEnv', () => {
  it('defaults to agenthive', () => {
    expect(tmuxSocketFromEnv(env({}))).toBe('agenthive');
  });
  it('accepts a safe name and rejects a path', () => {
    expect(tmuxSocketFromEnv(env({ AGENTHIVE_TMUX_SOCKET: 'test_1' }))).toBe('test_1');
    expect(tmuxSocketFromEnv(env({ AGENTHIVE_TMUX_SOCKET: '../evil' }))).toBe('agenthive');
  });
});

describe('tokenMatches', () => {
  it('matches only the exact token', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(TOKEN, TOKEN.slice(0, -1) + '0')).toBe(false);
    expect(tokenMatches(TOKEN, TOKEN + 'x')).toBe(false);
    expect(tokenMatches(TOKEN, undefined)).toBe(false);
    expect(tokenMatches(TOKEN, '')).toBe(false);
  });
});

describe('parsePaneList', () => {
  it('maps tagged panes and skips untagged ones', () => {
    const out = '%1\tclaude-a-1f2e\tsess-1\t1763000000\n%2\tclaude-b-0000\t\t1763000001\n%3\tclaude-c-9999\tsess-3\t1763000002\n';
    const panes = parsePaneList(out);
    expect([...panes.keys()]).toEqual(['sess-1', 'sess-3']);
    expect(panes.get('sess-3')).toEqual({ paneId: '%3', tmuxSession: 'claude-c-9999', createdAtMs: 1763000002000, previousSessionIds: [] });
  });
  it('reads the pane folder, and leaves it out when tmux gives none', () => {
    const panes = parsePaneList('%1\tclaude-a-1f2e\tsess-1\t1763000000\t\t/work/app\n%2\tclaude-b-0000\tsess-2\t1763000001\t\t\n');
    expect(panes.get('sess-1')?.cwd).toBe('/work/app');
    expect(panes.get('sess-2')).not.toHaveProperty('cwd');
  });
  it('reads the earlier session ids of a pane (after /clear or /resume)', () => {
    const panes = parsePaneList('%1\tclaude-a-1f2e\tsess-2\t1763000000\tsess-0 sess-1\n');
    expect(panes.get('sess-2')?.previousSessionIds).toEqual(['sess-0', 'sess-1']);
  });
  it('gives start time 0 when tmux did not give one', () => {
    expect(parsePaneList('%1\ts\tsess\n').get('sess')?.createdAtMs).toBe(0);
  });
  it('keeps the first pane when two claim one session', () => {
    const panes = parsePaneList('%1\tfirst\tsess\n%2\tsecond\tsess\n');
    expect(panes.get('sess')?.tmuxSession).toBe('first');
  });
  it('handles empty output', () => {
    expect(parsePaneList('').size).toBe(0);
  });
});

describe('movedSessionPane', () => {
  // sess-2 runs in %1, which ran sess-0 and sess-1 before (/clear, /resume).
  const panes = parsePaneList('%1\tclaude-a-1f2e\tsess-2\t1763000000\tsess-0 sess-1\n%2\tclaude-b-0000\tsess-9\t1763000001\t\n');

  it('finds the claude that ran a session earlier, and the session it runs now', () => {
    expect(movedSessionPane(panes, 'sess-1')).toEqual({ sessionId: 'sess-2', pane: panes.get('sess-2') });
  });
  it('is null for a session with its own pane, and for a session no pane ran', () => {
    expect(movedSessionPane(panes, 'sess-2')).toBeNull();
    expect(movedSessionPane(panes, 'sess-5')).toBeNull();
  });
});

describe('listSessionPanes', () => {
  it('asks the named tmux server for every pane', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: '%1\ts\tid-1\n' });
    const panes = await listSessionPanes('agenthive', run);
    expect(run).toHaveBeenCalledWith('tmux', ['-L', 'agenthive', 'list-panes', '-a', '-F', PANE_LIST_FORMAT]);
    expect(panes.get('id-1')?.paneId).toBe('%1');
  });
  it('is empty when no tmux server runs', async () => {
    const run = vi.fn().mockRejectedValue(new Error('no server running'));
    expect((await listSessionPanes('agenthive', run)).size).toBe(0);
  });
});

describe('parseShellList', () => {
  it('keeps only the shells from the "+" dialog, oldest first', () => {
    const stdout = [
      'term-web-cd34\t/w/web\t/w/web/src\t200',
      'claude-app-ab12\t/w/app\t/w/app\t100',
      'shell-6f1c-22ab\t/w/app\t/w/app\t100',
      'term-app-ab12\t/w/app\t/tmp\t150',
      '',
    ].join('\n');
    expect(parseShellList(stdout)).toEqual([
      { name: 'term-app-ab12', startDir: '/w/app', currentDir: '/tmp' },
      { name: 'term-web-cd34', startDir: '/w/web', currentDir: '/w/web/src' },
    ]);
  });
  it('gives the profile that the shell started with, and none on an older shell', () => {
    expect(parseShellList('term-app-ab12\t/w/app\t/w/app\t100\tpersonal\nterm-web-cd34\t/w/web\t/w/web\t200\t\n')).toEqual([
      { name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app', profile: 'personal' },
      { name: 'term-web-cd34', startDir: '/w/web', currentDir: '/w/web' },
    ]);
  });
  it('uses the start folder when tmux gives no current folder', () => {
    expect(parseShellList('term-app-ab12\t/w/app\t\t100\n')).toEqual([
      { name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app' },
    ]);
  });
});

describe('listNewShells', () => {
  it('asks the named tmux server for its sessions, and is empty when none runs', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: 'term-app-ab12\t/w/app\t/w/app\t100\n' });
    expect(await listNewShells('agenthive', run)).toEqual([{ name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app' }]);
    expect(run).toHaveBeenCalledWith('tmux', ['-L', 'agenthive', 'list-sessions', '-F', SHELL_LIST_FORMAT]);
    expect(await listNewShells('agenthive', vi.fn().mockRejectedValue(new Error('no server running')))).toEqual([]);
  });
});

describe('capturePaneScreen', () => {
  it('reads the screen of one pane, and is null when tmux fails', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: 'screen' });
    expect(await capturePaneScreen('agenthive', '%3', run)).toBe('screen');
    expect(run).toHaveBeenCalledWith('tmux', ['-L', 'agenthive', 'capture-pane', '-p', '-t', '%3']);
    expect(await capturePaneScreen('agenthive', '%3', vi.fn().mockRejectedValue(new Error('no pane')))).toBeNull();
  });
});

describe('tmuxSessionExists', () => {
  it('asks for the exact name, and is false when tmux says no', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: '' });
    expect(await tmuxSessionExists('agenthive', 'claude-app-ab12', run)).toBe(true);
    expect(run).toHaveBeenCalledWith('tmux', ['-L', 'agenthive', 'has-session', '-t', '=claude-app-ab12']);
    expect(await tmuxSessionExists('agenthive', 'claude-x', vi.fn().mockRejectedValue(new Error('no')))).toBe(false);
  });
});

describe('killTmuxSession', () => {
  it('kills the exact name, and is false when no session has it', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: '' });
    expect(await killTmuxSession('agenthive', 'term-app-ab12', run)).toBe(true);
    expect(run).toHaveBeenCalledWith('tmux', ['-L', 'agenthive', 'kill-session', '-t', '=term-app-ab12']);
    expect(await killTmuxSession('agenthive', 'term-x', vi.fn().mockRejectedValue(new Error("can't find session")))).toBe(false);
  });
});

describe('attachArgs / tmuxEnv', () => {
  it('attaches by exact session name', () => {
    expect(attachArgs('agenthive', 'claude-x-1')).toEqual(['-L', 'agenthive', 'attach-session', '-t', '=claude-x-1']);
  });
  it('drops TMUX and TMUX_PANE so tmux agrees to attach', () => {
    expect(tmuxEnv(env({ TMUX: '/tmp/x,1,0', TMUX_PANE: '%1', HOME: '/h' }))).toEqual({ HOME: '/h' });
  });
});

/** A fake pty that records what the hub does to it. */
function fakePty(): PtyLike & { written: string[]; sizes: Array<[number, number]>; killed: boolean } {
  const pty = {
    written: [] as string[],
    sizes: [] as Array<[number, number]>,
    killed: false,
    onData: () => ({ dispose() {} }),
    onExit: () => ({ dispose() {} }),
    write(data: string) { pty.written.push(data); },
    resize(cols: number, rows: number) { pty.sizes.push([cols, rows]); },
    kill() { pty.killed = true; },
  };
  return pty;
}

describe('createTerminalHub', () => {
  it('routes keys and sizes to the pty of an id', () => {
    const hub = createTerminalHub(() => 'id-1');
    const pty = fakePty();
    expect(hub.add(pty)).toBe('id-1');
    expect(hub.write('id-1', 'ls\r')).toBe(true);
    expect(hub.resize('id-1', 120, 40)).toBe(true);
    expect(pty.written).toEqual(['ls\r']);
    expect(pty.sizes).toEqual([[120, 40]]);
  });
  it('answers false for an unknown id', () => {
    const hub = createTerminalHub();
    expect(hub.write('nope', 'x')).toBe(false);
    expect(hub.resize('nope', 80, 24)).toBe(false);
  });
  it('close kills the pty and forgets it; remove only forgets', () => {
    let n = 0;
    const hub = createTerminalHub(() => `id-${++n}`);
    const a = fakePty();
    const b = fakePty();
    hub.add(a);
    hub.add(b);
    hub.close('id-1');
    hub.remove('id-2');
    expect(a.killed).toBe(true);
    expect(b.killed).toBe(false);
    expect(hub.size()).toBe(0);
  });
});

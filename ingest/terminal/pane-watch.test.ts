/**
 * Tests for the pane watch.
 *
 * WHY: the left bar shows a claude with no prompt, and the pages show a dialog
 * you can answer, fast only through this watch. So it must report a pane that
 * starts, ends, changes session, or shows or closes a dialog, and nothing else.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paneSetKey, paneStateKey, watchPanes } from './pane-watch.js';
import type { SessionPane } from './tmux.js';

const pane = (paneId: string): SessionPane => ({ paneId, tmuxSession: `claude-${paneId}`, createdAtMs: 0, previousSessionIds: [] });

describe('paneSetKey', () => {
  it('is the same for the same panes in another order, and differs for a new session id', () => {
    const a = new Map([['s-1', pane('%1')], ['s-2', pane('%2')]]);
    const b = new Map([['s-2', pane('%2')], ['s-1', pane('%1')]]);
    expect(paneSetKey(a)).toBe(paneSetKey(b));
    expect(paneSetKey(new Map([['s-3', pane('%1')], ['s-2', pane('%2')]]))).not.toBe(paneSetKey(a));
  });
});

describe('paneStateKey', () => {
  it('adds the dialog of each pane that shows one, in a fixed order', async () => {
    const panes = new Map([['s-2', pane('%2')], ['s-1', pane('%1')]]);
    const dialogs: Record<string, string | null> = { '%1': 'aaaa', '%2': null };
    const key = await paneStateKey(async () => panes, async (_sessionId, paneId) => dialogs[paneId]);
    expect(key).toBe(`${paneSetKey(panes)} %1?aaaa`);
    dialogs['%2'] = 'bbbb';
    expect(await paneStateKey(async () => panes, async (_sessionId, paneId) => dialogs[paneId])).toBe(`${paneSetKey(panes)} %1?aaaa %2?bbbb`);
    expect(await paneStateKey(async () => new Map(), async () => 'never')).toBe('');
  });
});

describe('watchPanes', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('calls onChange only when a pane starts or ends, not on the first read', async () => {
    const reads = [
      new Map([['s-1', pane('%1')]]),
      new Map([['s-1', pane('%1')]]),
      new Map([['s-1', pane('%1')], ['s-2', pane('%2')]]),
      new Map([['s-2', pane('%2')]]),
    ];
    let i = 0;
    const onChange = vi.fn();
    const stop = watchPanes(async () => paneSetKey(reads[Math.min(i++, reads.length - 1)]), onChange, 100);
    await vi.advanceTimersByTimeAsync(0);
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).toHaveBeenCalledTimes(2);
    stop();
  });

  it('reads no more after stop', async () => {
    const readKey = vi.fn(async () => '');
    const stop = watchPanes(readKey, vi.fn(), 100);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(readKey).toHaveBeenCalledTimes(1);
  });
});

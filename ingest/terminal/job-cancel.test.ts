/**
 * Job cancel tests.
 *
 * WHY: a cancel types into a running agent. It must name the right stop tool
 * and id, and it must type nothing into a dialog, after a draft, or in tmux
 * copy mode.
 */

import { describe, expect, it, vi } from 'vitest';
import { promptBoxState, sendStopRequest, stopRequestText, type CancelDeps } from './job-cancel.js';

const RULE = '─'.repeat(40);
/** The bottom of a busy claude screen, as tmux capture-pane -p gives it, with the prompt box lines. */
const screen = (...box: string[]) => [
  '❯ an earlier prompt in the history',
  '✶ Reticulating… (5m 0s · ↓ 24.1k tokens)',
  RULE,
  ...box,
  RULE,
  '  Opus 5.5 | effort: high | ctx: 13%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt',
  '',
].join('\n');

describe('stopRequestText', () => {
  it('names the stop tool and the id of each kind', () => {
    expect(stopRequestText({ kind: 'bash', taskId: 'b1' })).toBe(
      'From the AgentHive Jobs tab: stop background task b1 with TaskStop. Do not start it again.');
    expect(stopRequestText({ kind: 'monitor', taskId: 'm1' })).toContain('stop monitor m1 with TaskStop');
    expect(stopRequestText({ kind: 'agent', taskId: 'a1' })).toContain('stop background agent a1 with TaskStop');
    expect(stopRequestText({ kind: 'cron', taskId: '4ec6ea4e' })).toBe(
      'From the AgentHive Jobs tab: delete cron job 4ec6ea4e with CronDelete.');
    expect(stopRequestText({ kind: 'loop' })).toContain('Call ScheduleWakeup with stop: true');
  });
  it('is null for a job with no id yet', () => {
    expect(stopRequestText({ kind: 'bash' })).toBeNull();
    expect(stopRequestText({ kind: 'cron' })).toBeNull();
  });
});

describe('promptBoxState', () => {
  it('sees an empty box, also with the no-break space claude draws after the prompt mark', () => {
    expect(promptBoxState(screen('❯ '))).toBe('empty');
    expect(promptBoxState(screen('❯'))).toBe('empty');
  });
  it('sees a draft on the first line or on a later line', () => {
    expect(promptBoxState(screen('❯ fix the tests'))).toBe('draft');
    expect(promptBoxState(screen('❯ ', '  second line'))).toBe('draft');
  });
  // WHY: claude 2.1.330 writes the /rename name into the top edge of the box,
  // and every mission is a named session.
  it('sees the box of a named session, whose top edge holds the name', () => {
    const named = (...box: string[]) => screen(...box).replace(RULE, `${RULE} pest control ─`);
    expect(promptBoxState(named('❯ '))).toBe('empty');
    expect(promptBoxState(named('❯ fix the tests'))).toBe('draft');
  });
  it('is none for a dialog, bash mode, or a box with no bottom edge', () => {
    const dialog = ['Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ''].join('\n');
    expect(promptBoxState(dialog)).toBe('none');
    expect(promptBoxState(screen('! '))).toBe('none');
    expect(promptBoxState([RULE, '❯ ', ''].join('\n'))).toBe('none');
  });
});

describe('sendStopRequest', () => {
  /** A fake tmux: display-message gives the mode, capture-pane the screen. */
  const fake = (mode: string, shown: string) => {
    const run = vi.fn<CancelDeps['run']>(async (_file, args) => {
      if (args.includes('display-message')) return { stdout: `${mode}\n` };
      if (args.includes('capture-pane')) return { stdout: shown };
      return { stdout: '' };
    });
    return { run, deps: { socket: 'agenthive', run, sleep: async () => {} } satisfies CancelDeps };
  };
  const sent = (run: ReturnType<typeof fake>['run']) =>
    run.mock.calls.map(([, args]) => args).filter((args) => args.includes('send-keys'));

  it('types the text, then Enter, into an empty prompt box', async () => {
    const { run, deps } = fake('0', screen('❯ '));
    expect(await sendStopRequest('%3', 'stop it', deps)).toEqual({ sent: true });
    expect(sent(run)).toEqual([
      ['-L', 'agenthive', 'send-keys', '-t', '%3', '-l', 'stop it'],
      ['-L', 'agenthive', 'send-keys', '-t', '%3', 'Enter'],
    ]);
  });
  it('types nothing in copy mode, after a draft, or into a dialog', async () => {
    for (const [mode, shown, reason] of [
      ['1', screen('❯ '), 'copy mode'],
      ['0', screen('❯ half a prompt'), 'has text'],
      ['0', 'Do you want to proceed?\n ❯ 1. Yes\n', 'dialog'],
    ]) {
      const { run, deps } = fake(mode, shown);
      const result = await sendStopRequest('%3', 'stop it', deps);
      expect(result).toEqual({ error: expect.stringContaining(reason) });
      expect(sent(run)).toEqual([]);
    }
  });
  it('names the action to do again in its reason', async () => {
    const { deps } = fake('0', screen('❯ half a prompt'));
    expect(await sendStopRequest('%3', 'go on', deps, 'approve')).toEqual({ error: expect.stringMatching(/then approve again\.$/) });
    expect(await sendStopRequest('%3', 'stop it', deps)).toEqual({ error: expect.stringMatching(/then cancel again\.$/) });
  });
  it('says the pane closed when tmux fails', async () => {
    const deps: CancelDeps = { socket: 'agenthive', run: async () => { throw new Error('no pane'); }, sleep: async () => {} };
    expect(await sendStopRequest('%3', 'stop it', deps)).toEqual({ error: 'The pane of this session closed' });
  });
});

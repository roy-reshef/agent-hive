/**
 * Tests for answering a dialog in a claude pane.
 *
 * WHY: these keys go into a running agent. A key in the wrong dialog picks a
 * wrong option, so the "same dialog" check must hold before every key.
 */

import { describe, expect, it, vi } from 'vitest';
import type { DialogView } from '../../types/hive.js';
import { answerDialog, isPromptCommand, type AnswerDeps } from './dialog-answer.js';

const permission: DialogView = {
  kind: 'permission',
  text: 'Bash command\nnpm test\nDo you want to proceed?',
  options: [{ key: '1', label: 'Yes' }, { key: '2', label: 'Yes, and do not ask again' }, { key: '3', label: 'No' }],
  textKey: '3',
  answerable: true,
  signature: 'aaaaaaaaaaaaaaaa',
};
const question: DialogView = {
  kind: 'question',
  text: 'Which color?',
  options: [{ key: '1', label: 'Red' }, { key: '2', label: 'Blue' }],
  textKey: '3',
  answerable: true,
  signature: 'bbbbbbbbbbbbbbbb',
};

/**
 * A fake pane: display-message gives the mode; capture-pane gives the next
 * screen of the list (the last one again when the list ends). Screens are
 * names that the fake rules read.
 */
function fake(screens: string[], options: { mode?: string; dialog?: DialogView | null; failAt?: string } = {}) {
  let read = 0;
  const run = vi.fn<AnswerDeps['run']>(async (_file, args) => {
    if (options.failAt && args.includes(options.failAt)) throw new Error('no pane');
    if (args.includes('display-message')) return { stdout: `${options.mode ?? '0'}\n` };
    if (args.includes('capture-pane')) return { stdout: screens[Math.min(read++, screens.length - 1)] };
    return { stdout: '' };
  });
  const deps: AnswerDeps = {
    socket: 'agenthive',
    run,
    sleep: vi.fn(async () => {}),
    readDialog: (screen) => (screen === 'dialog' ? (options.dialog === undefined ? permission : options.dialog) : null),
    answerFieldOpen: (screen) => screen === 'field',
  };
  /** The send-keys calls, as the keys they typed. */
  const typed = () => run.mock.calls.filter(([, args]) => args.includes('send-keys')).map(([, args]) => args.slice(args.indexOf(paneArg) + 1));
  return { run, deps, typed };
}
const paneArg = '%3';

describe('answerDialog', () => {
  it('types the option key alone when the pane shows the same dialog', async () => {
    const { deps, typed } = fake(['dialog']);
    expect(await answerDialog('%3', { signature: permission.signature, key: '1' }, deps)).toEqual({ sent: true });
    expect(typed()).toEqual([['-l', '1']]);
  });

  it('types the text option key, waits for the place of the text, then types the text and Enter', async () => {
    const { deps, typed } = fake(['dialog', 'dialog', 'field']);
    const result = await answerDialog('%3', { signature: permission.signature, key: '3', text: 'Run the unit tests only' }, deps);
    expect(result).toEqual({ sent: true });
    expect(typed()).toEqual([['-l', '3'], ['-l', 'Run the unit tests only'], ['Enter']]);
  });

  it('types nothing when the dialog changed, is gone, or cannot be answered', async () => {
    for (const [dialog, signature, reason] of [
      [{ ...permission, signature: 'cccccccccccccccc' }, permission.signature, 'changed'],
      [null, permission.signature, 'gone'],
      [{ ...question, answerable: false }, question.signature, 'cannot answer'],
    ] as const) {
      const { deps, typed } = fake(['dialog'], { dialog });
      const result = await answerDialog('%3', { signature, key: '1' }, deps);
      expect(result).toEqual({ error: expect.stringContaining(reason) });
      expect(typed()).toEqual([]);
    }
  });

  it('types nothing in copy mode, for an unknown option, or text with a key that takes none', async () => {
    const copy = fake(['dialog'], { mode: '1' });
    expect(await answerDialog('%3', { signature: permission.signature, key: '1' }, copy.deps)).toEqual({ error: expect.stringContaining('copy mode') });
    const unknown = fake(['dialog']);
    expect(await answerDialog('%3', { signature: permission.signature, key: '7' }, unknown.deps)).toEqual({ error: 'This dialog has no such option.' });
    const noText = fake(['dialog']);
    expect(await answerDialog('%3', { signature: permission.signature, key: '1', text: 'hi' }, noText.deps)).toEqual({ error: 'This option takes no text.' });
    expect([...copy.typed(), ...unknown.typed(), ...noText.typed()]).toEqual([]);
  });

  it('refuses text that runs a command in the prompt box after "No", before any key', async () => {
    const { deps, typed } = fake(['dialog']);
    const result = await answerDialog('%3', { signature: permission.signature, key: '3', text: '/clear' }, deps);
    expect(result).toEqual({ error: expect.stringContaining('runs a command') });
    expect(typed()).toEqual([]);
  });

  it('types the key but not the text when the place for the text does not show', async () => {
    const { deps, typed } = fake(['dialog', 'dialog'], { dialog: question });
    const result = await answerDialog('%3', { signature: question.signature, key: '3', text: 'Green' }, deps);
    expect(result).toEqual({ error: expect.stringContaining('did not open') });
    expect(typed()).toEqual([['-l', '3']]);
  });

  it('says the pane closed when tmux fails', async () => {
    const { deps } = fake(['dialog'], { failAt: 'display-message' });
    expect(await answerDialog('%3', { signature: permission.signature, key: '1' }, deps)).toEqual({ error: 'The pane of this session closed' });
  });
});

describe('isPromptCommand', () => {
  it('finds a slash command, a shell command and a memory note, also after spaces', () => {
    expect(['/clear', ' !rm', '# note'].map(isPromptCommand)).toEqual([true, true, true]);
    expect(['Use /tmp instead', 'Stop', '2 apples'].map(isPromptCommand)).toEqual([false, false, false]);
  });
});

/**
 * Tests for the Claude Code dialog reader.
 *
 * WHY: the dashboard types into a pane on what this reads. The screens copy
 * real claude 2.1.332 panes (a Bash and an Edit prompt, a question, a question
 * with many choices and one with two questions), with shorter paths.
 */

import { describe, expect, it } from 'vitest';
import { answerFieldOpen, homeAsTilde, readDialog } from './dialog';

const WIDTH = 80;
const RULE = '─'.repeat(WIDTH);
const DASHED = '╌'.repeat(WIDTH);
/** A path that fills option 2 to one column before the pane edge, where claude cuts it. */
const LONG_OPTION = '   2. Yes, and always allow access to /work/' + 'a'.repeat(WIDTH - 44);

const bash = [
  '● Writing 6*7 output to answer.txt',
  '',
  RULE,
  ' Bash command',
  ' Tip: auto mode handles these prompts for you',
  ' Write 6*7 output to answer.txt',
  DASHED,
  ' python3 -c "print(6*7)" > answer.txt',
  DASHED,
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  LONG_OPTION,
  '      bbbb from this project',
  '   3. Yes, and switch to auto mode · auto mode handles these prompts for you',
  '   4. No',
  '',
  ' Esc to cancel · Tab to amend',
].join('\n');

const edit = [
  RULE,
  ' Edit file',
  ' notes.md',
  DASHED,
  ' 1 -hello',
  ' 1 +world',
  ' 2  second line',
  DASHED,
  ' Do you want to make this edit to notes.md?',
  ' ❯ 1. Yes',
  '   2. Yes, and switch to accept edits for this session',
  '      (shift+tab)',
  '   3. No',
  '',
  ' Esc to cancel · Tab to amend',
].join('\n');

/** A question; cursor is the number of the option the cursor is on. */
const question = (cursor = 1, typed = 'Type something.') => [
  '❯ Ask me which color I like',
  RULE,
  ' ☐ Color',
  '',
  'Which color do you like?',
  '',
  `${cursor === 1 ? '❯' : ' '} 1. Red`,
  '     Warm color',
  `${cursor === 2 ? '❯' : ' '} 2. Blue`,
  '     Cool color',
  `${cursor === 3 ? '❯' : ' '} 3. ${typed}`,
  RULE,
  '  4. Chat about this',
  '',
  'Enter to select · ↑/↓ to navigate · Esc to cancel',
].join('\n');

const manyChoices = [
  RULE,
  '←  ☐ Toppings  ✔ Submit  →',
  '',
  'Which toppings?',
  '',
  '❯ 1. [ ] Cheese',
  '  2. [ ] Olives',
  '  3. [ ] Type something',
  '     Submit',
  RULE,
  '  4. Chat about this',
  '',
  'Enter to select · ↑/↓ to navigate · Esc to cancel',
].join('\n');

const twoQuestions = [
  RULE,
  '←  ☐ Size  ☐ Drink  ✔ Submit  →',
  '',
  'Which size?',
  '',
  '❯ 1. Small',
  '  2. Large',
  '  3. Type something.',
  RULE,
  '  4. Chat about this',
  '',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
].join('\n');

const promptBox = (draft = '') => ['  Interrupted · What should Claude do instead?', '', RULE, `❯ ${draft}`, RULE, '  ⏸ manual mode on'].join('\n');

describe('readDialog', () => {
  it('reads a Bash permission prompt: its text, every option, and No for your own text', () => {
    const dialog = readDialog(bash);
    expect(dialog).toMatchObject({
      kind: 'permission',
      text: [
        'Bash command',
        'Tip: auto mode handles these prompts for you',
        'Write 6*7 output to answer.txt',
        '',
        'python3 -c "print(6*7)" > answer.txt',
        '',
        'Do you want to proceed?',
      ].join('\n'),
      textKey: '4',
      answerable: true,
    });
    expect(dialog?.options.map((option) => option.key)).toEqual(['1', '2', '3', '4']);
    expect(dialog?.options[0].label).toBe('Yes');
    expect(dialog?.signature).toMatch(/^[0-9a-f]{16}$/);
  });

  it('joins a label that claude cut at the pane edge with no space, and a shorter line with one', () => {
    expect(readDialog(bash)?.options[1].label).toBe(`Yes, and always allow access to /work/${'a'.repeat(WIDTH - 44)}bbbb from this project`);
    expect(readDialog(edit)?.options[1].label).toBe('Yes, and switch to accept edits for this session (shift+tab)');
  });

  it('writes the home folder in a permission option as ~, and keeps the text and the signature', () => {
    const home = readDialog(bash, '/work');
    const other = readDialog(bash, '/elsewhere');
    expect(home?.options[1].label).toBe(`Yes, and always allow access to ~/${'a'.repeat(WIDTH - 44)}bbbb from this project`);
    expect(home?.text).toBe(other?.text);
    expect(home?.signature).toBe(other?.signature);
  });

  it('reads an Edit prompt with its diff, and a bare "No"', () => {
    const dialog = readDialog(edit);
    expect(dialog?.text).toBe('Edit file\nnotes.md\n\n1 -hello\n1 +world\n2  second line\n\nDo you want to make this edit to notes.md?');
    expect(dialog?.textKey).toBe('3');
  });

  it('reads a question: the choices with their descriptions, and "Type something." for your own text', () => {
    expect(readDialog(question())).toMatchObject({
      kind: 'question',
      text: ' ☐ Color\n\nWhich color do you like?',
      options: [{ key: '1', label: 'Red', detail: 'Warm color' }, { key: '2', label: 'Blue', detail: 'Cool color' }],
      textKey: '3',
      answerable: true,
    });
  });

  it('keeps the signature when the cursor moves, and changes it when you type into "Type something."', () => {
    const signature = readDialog(question(1))?.signature;
    expect(readDialog(question(2))?.signature).toBe(signature);
    expect(readDialog(question(3, 'Green, it is calm'))?.signature).not.toBe(signature);
    expect(readDialog(bash)?.signature).not.toBe(signature);
  });

  it('does not answer a question while its terminal has a draft in "Type something."', () => {
    const typing = readDialog(question(3, 'Green, it is calm'));
    expect(typing).toMatchObject({ kind: 'question', answerable: false });
    expect(typing?.textKey).toBeUndefined();
    expect(typing?.options.map((option) => option.label)).toEqual(['Red', 'Blue']);
  });

  it('leaves out a choice description that only says the label again', () => {
    const same = question().replace('     Warm color', '     Red');
    expect(readDialog(same)?.options[0]).toEqual({ key: '1', label: 'Red' });
  });

  it('does not answer a question with many choices at once, or with several questions', () => {
    expect(readDialog(manyChoices)).toMatchObject({ kind: 'question', answerable: false });
    expect(readDialog(twoQuestions)).toMatchObject({ kind: 'question', answerable: false });
  });

  it('reads no dialog from a prompt box, a list without option 1, or a dialog with no footer', () => {
    expect(readDialog(promptBox())).toBeNull();
    expect(readDialog(['  2. Yes', '  3. No', '', ' Esc to cancel'].join('\n'))).toBeNull();
    expect(readDialog(bash.split('\n').slice(0, -2).join('\n'))).toBeNull();
    expect(readDialog('')).toBeNull();
  });

  it('reads the text from the top of the screen when the dialog is taller than the screen', () => {
    expect(readDialog(bash.split('\n').slice(4).join('\n'))?.text.startsWith('Tip: auto mode')).toBe(true);
  });
});

describe('homeAsTilde', () => {
  it('writes the home folder as ~ only where it is a whole path', () => {
    expect(homeAsTilde('Yes, and always allow access to /home/me/app/src for this session', '/home/me'))
      .toBe('Yes, and always allow access to ~/app/src for this session');
    expect(homeAsTilde('cd /home/me && ls', '/home/me')).toBe('cd ~ && ls');
    expect(homeAsTilde('/home/me2/app and /x/home/me/app', '/home/me')).toBe('/home/me2/app and /x/home/me/app');
    expect(homeAsTilde('/home/me.d/x', '/home/me.d')).toBe('~/x');
    expect(homeAsTilde('/home/meXd/x', '/home/me.d')).toBe('/home/meXd/x');
    expect(homeAsTilde('/home/me/a', '/')).toBe('/home/me/a');
  });
});

describe('answerFieldOpen', () => {
  it('is true for a question only when the cursor is on its empty "Type something."', () => {
    const dialog = { kind: 'question' as const, textKey: '3' };
    expect(answerFieldOpen(question(3), dialog)).toBe(true);
    expect(answerFieldOpen(question(1), dialog)).toBe(false);
    expect(answerFieldOpen(question(3, 'Green'), dialog)).toBe(false);
    expect(answerFieldOpen(question(3), { kind: 'question' })).toBe(false);
  });

  it('is true for a permission prompt only when claude shows its empty prompt box', () => {
    const dialog = { kind: 'permission' as const, textKey: '4' };
    expect(answerFieldOpen(promptBox(), dialog)).toBe(true);
    expect(answerFieldOpen(promptBox('my draft'), dialog)).toBe(false);
    expect(answerFieldOpen(bash, dialog)).toBe(false);
  });
});

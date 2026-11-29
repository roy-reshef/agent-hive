/**
 * Claude Code dialogs on a pane screen: the text and the options of a
 * permission prompt or a question, so the dashboard can show it and answer it.
 *
 * WHAT: readDialog reads the dialog at the bottom of a screen; answerFieldOpen
 * tells when the place for your own text shows after its option key.
 * WHY the screen: claude writes neither dialog to the transcript before you
 * answer it.
 * [likely] stable: this is claude's UI text (checked on 2.1.332), not an API.
 * When it changes, readDialog gives null: the dashboard then shows the wait
 * with a link to the terminal, and types nothing.
 *
 * @module ingest/providers/claude-code/dialog
 */

import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import type { DialogOption, DialogView } from '@/types/hive';
import { promptBoxState } from '../../terminal/job-cancel';

/** The line under the options: "Esc to cancel · Tab to amend", "Enter to select · ...". */
const FOOTER = /\b(?:Esc to cancel|Enter to select)\b/;
/** How many lines at the bottom of the screen can hold the footer. */
const FOOTER_LINES = 4;
/** A full-width rule: the top edge of a dialog, and the line between "Type something." and "Chat about this". */
const RULE = /^─{10,}/;
/** A dashed rule: claude puts the command or the diff of a permission prompt between two. */
const DASHED = /^\s*╌{10,}\s*$/;
/** An option: a cursor or not, its number and a dot, its text. The box border of older claude versions may be around it. */
const OPTION = /^[\s│|]*(?:[❯›>]\s*)?(\d{1,2})\.\s+(.*?)[\s│|]*$/;
/** The cursor in front of the selected option. */
const CURSOR = /^([\s│|]*)[❯›>]/;
/** A line under an option: its description, or the rest of a long label. */
const UNDER_OPTION = /^\s{3,}\S/;
/** The question option that takes your own text; "[ ] Type something" in a question with many choices. */
const TYPE_SOMETHING = /^(?:\[.\]\s*)?Type something\.?$/;
const CHAT_ABOUT = /^Chat about this$/;
/** The No option of a permission prompt or a plan approval. */
const NO_OPTION = /^(?:No|Deny)\b/;
/** A choice of a question with many choices at once: "[ ] Cheese". */
const CHECKBOX = /^\[.\]/;
/** The tab row of a dialog with several questions, or with many choices: "←  ☐ Size  ☐ Drink  ✔ Submit  →". */
const TAB_ROW = /^\s*←/;

/** An option as found on the screen: its first line and the lines under it. */
interface ScreenOption {
  key: string;
  label: string;
  /** Its first line, as on the screen */
  raw: string;
  /** The lines under it */
  under: string[];
  /** A rule is under it: the text option of a question ("Type something.", or what you typed there) */
  aboveRule: boolean;
}

/**
 * The text lines without their common indent, dashed rules as empty lines,
 * no empty lines at the start or the end, and no two empty lines in a row.
 *
 * @param lines - Screen lines
 */
function plainText(lines: readonly string[]): string {
  const kept = lines.map((line) => (DASHED.test(line) ? '' : line));
  const indent = Math.min(...kept.filter((line) => line.trim() !== '').map((line) => line.length - line.trimStart().length));
  return kept
    .map((line) => line.slice(Number.isFinite(indent) ? indent : 0))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

/**
 * The label of a permission option, with the rest of a long label joined on.
 *
 * WHY no space after a full line: claude cuts a word that is longer than the
 * dialog, such as a path, one column before the pane edge. A shorter line ends
 * at a space.
 *
 * @param option - The option on the screen
 * @param width  - The pane width: the longest screen line
 */
function joinedLabel(option: ScreenOption, width: number): string {
  let label = option.label;
  let before = option.raw;
  for (const line of option.under) {
    label += (before.length >= width - 1 ? '' : ' ') + line.trim();
    before = line;
  }
  return label;
}

/**
 * The text with the home folder written as ~, as a shell writes it.
 *
 * WHY: claude writes full paths in permission options ("Yes, and always allow
 * access to /home/me/dev/app/src for this session"). The home part is long and
 * says nothing, and it pushes the end of the label, which says what the option
 * does, further down the button.
 * WHAT: only a whole path: "/home/me" in "/home/me2" or in "/x/home/me" stays.
 *
 * @param text - An option label
 * @param home - The home folder, such as /home/me
 */
export function homeAsTilde(text: string, home: string): string {
  if (home === '' || home === '/') return text;
  const path = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(^|[^\\w./~-])${path}(?![^/\\s)\`'",:;])`, 'g'), '$1~');
}

/**
 * The options above the footer, top first, up to option 1; null when the
 * lines there are not a list of options 1 to n.
 *
 * @param lines  - Screen lines, trailing spaces cut
 * @param footer - Index of the footer line
 * @returns The options and the index of option 1
 */
function optionsAbove(lines: readonly string[], footer: number): { options: ScreenOption[]; first: number } | null {
  const options: ScreenOption[] = [];
  let under: string[] = [];
  let ruleBelow = false;
  for (let i = footer - 1; i >= 0; i--) {
    const line = lines[i];
    const option = OPTION.exec(line);
    if (option) {
      options.unshift({ key: option[1], label: option[2], raw: line, under, aboveRule: ruleBelow });
      under = [];
      ruleBelow = false;
      if (option[1] === '1') {
        return options.every((each, n) => each.key === String(n + 1)) ? { options, first: i } : null;
      }
    } else if (line.trim() === '' && options.length === 0 && under.length === 0) {
      continue;
    } else if (RULE.test(line) && options.length > 0) {
      ruleBelow = true;
    } else if (UNDER_OPTION.test(line)) {
      under.unshift(line);
    } else {
      return null;
    }
  }
  return null;
}

/**
 * Read the permission prompt or question at the bottom of a claude screen.
 *
 * WHAT: the footer ("Esc to cancel", "Enter to select") is in the last lines;
 * above it are the options 1 to n; the dialog text runs from the rule above
 * option 1 (or the top of the screen) down to option 1. A question has a rule
 * under its text option ("Type something.") and "Chat about this" under the
 * rule; else it is a permission prompt (a tool or a plan).
 * WHY a question with text in its text option is not answerable: you are
 * typing an answer in its terminal, and a key would throw your draft away.
 * WHY the signature leaves out the cursor: you can move it with the arrow keys
 * in the terminal; the dialog is still the same. Text you type into "Type
 * something." changes the signature: a key then would send your draft.
 * WHY a question with tabs or check boxes is not answerable: it needs arrow
 * keys, space and Enter in the right order, and one wrong key picks the wrong
 * answer.
 *
 * @param screen - The pane's screen text (tmux capture-pane -p)
 * @param home   - The home folder, written as ~ in permission options
 * @returns The dialog, or null when the screen shows none that this reads
 */
export function readDialog(screen: string, home: string = homedir()): DialogView | null {
  const lines = screen.replace(/\s+$/, '').split('\n').map((line) => line.trimEnd());
  let footer = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - FOOTER_LINES); i--) {
    if (FOOTER.test(lines[i])) {
      footer = i;
      break;
    }
  }
  if (footer < 0) return null;
  const found = optionsAbove(lines, footer);
  if (!found) return null;

  let top = found.first - 1;
  while (top >= 0 && !RULE.test(lines[top])) top--;
  const body = lines.slice(top + 1, found.first);
  const shown = lines.slice(top + 1, footer).map((line) => line.replace(CURSOR, '$1 '));
  const signature = createHash('sha256').update(shown.join('\n')).digest('hex').slice(0, 16);
  const text = plainText(body);

  const isTextOption = (option: ScreenOption) => option.aboveRule || TYPE_SOMETHING.test(option.label);
  const isQuestion = found.options.some((option) => isTextOption(option) || CHAT_ABOUT.test(option.label));
  if (isQuestion) {
    const textOption = found.options.find(isTextOption);
    const draft = textOption !== undefined && !TYPE_SOMETHING.test(textOption.label);
    const choices = found.options.filter((option) => !isTextOption(option) && !CHAT_ABOUT.test(option.label));
    return {
      kind: 'question',
      text,
      options: choices.map((option): DialogOption => {
        const detail = option.under.map((line) => line.trim()).join('\n');
        return { key: option.key, label: option.label, ...(detail && detail !== option.label ? { detail } : {}) };
      }),
      ...(textOption && !draft ? { textKey: textOption.key } : {}),
      answerable: !draft && !body.some((line) => TAB_ROW.test(line)) && !found.options.some((option) => CHECKBOX.test(option.label)),
      signature,
    };
  }
  const width = Math.max(...lines.map((line) => line.length));
  const textKey = [...found.options].reverse().find((option) => NO_OPTION.test(option.label))?.key;
  return {
    kind: 'permission',
    text,
    options: found.options.map((option) => ({ key: option.key, label: homeAsTilde(joinedLabel(option, width), home) })),
    ...(textKey ? { textKey } : {}),
    answerable: true,
    signature,
  };
}

/**
 * True when the screen shows the place for your own text, after the key of
 * the dialog's text option.
 *
 * WHAT: a question shows the cursor on its empty "Type something." option,
 * which is now a text field. A permission prompt closes after "No", and claude
 * shows an empty prompt box ("What should Claude do instead?").
 * WHY the check: the text goes where the cursor is. Into the dialog it would
 * pick options; after a draft it would join the draft.
 *
 * @param screen - The pane's screen text after the key
 * @param dialog - The dialog the key answered
 */
export function answerFieldOpen(screen: string, dialog: Pick<DialogView, 'kind' | 'textKey'>): boolean {
  if (dialog.kind === 'permission') return promptBoxState(screen) === 'empty';
  if (!dialog.textKey || !/^\d{1,2}$/.test(dialog.textKey)) return false;
  return new RegExp(`^[\\s│|]*[❯›>]\\s*${dialog.textKey}\\.\\s+Type something\\.?\\s*$`, 'm').test(screen);
}

/**
 * Answer a dialog from the dashboard: type the option key, and your own text,
 * into a claude pane.
 *
 * WHAT: reads the pane again, and types only when it still shows the dialog
 * the page showed (the same signature). For your own text it types the key
 * of the text option first, waits until the place for the text shows (the
 * field of "Type something.", or the empty prompt box after "No"), then types
 * the text and presses Enter.
 * WHY the checks: keys go where the cursor is. A key in another dialog picks
 * a wrong option, text in a dialog picks options, and tmux copy mode eats the
 * keys. The Jobs tab cancel (job-cancel.ts) makes the same checks.
 *
 * @module ingest/terminal/dialog-answer
 */

import type { DialogView } from '../../types/hive.js';
import type { AnswerDialogRequest } from '../../types/terminal.js';

/** How long the place for your text may take to show after the key. */
export const FIELD_WAIT_MS = 2_000;
/** How often the screen is read while it waits. */
const FIELD_POLL_MS = 150;

/**
 * True when a text is a command in claude's prompt box: a slash command, a
 * shell command (!), or a memory note (#).
 *
 * WHY: the text you give with "No" goes into the prompt box, where such a
 * text runs a command in place of telling claude what to do.
 *
 * @param text - Your own text
 */
export function isPromptCommand(text: string): boolean {
  return /^\s*[/!#]/.test(text);
}

/** What answerDialog needs; fakes in tests. */
export interface AnswerDeps {
  /** tmux server name (tmux -L) */
  socket: string;
  /** Runs tmux; rejects on a non-zero exit */
  run: (file: string, args: string[]) => Promise<{ stdout: string }>;
  /** Waits ms milliseconds */
  sleep: (ms: number) => Promise<void>;
  /** The provider's dialog reader (LiveSignals.readDialog) */
  readDialog: (screen: string) => DialogView | null;
  /** The provider's check for the place of your text (LiveSignals.answerFieldOpen) */
  answerFieldOpen: (screen: string, dialog: Pick<DialogView, 'kind' | 'textKey'>) => boolean;
}

/**
 * Type the answer to the dialog of a claude pane, when it is safe.
 *
 * WHY no Enter after an option key: claude picks the option on its number.
 * WHY a pause before the Enter after text: claude reads fast input as a
 * paste, and an Enter inside a paste is a new line, not a send (as in
 * job-cancel.ts).
 *
 * @param paneId  - The claude pane, such as %3
 * @param request - The signature the page showed, the option key, and your text or none
 * @param deps    - tmux, a clock and the provider's dialog rules
 * @returns sent, or the reason nothing (or only the key) was typed
 */
export async function answerDialog(
  paneId: string,
  request: AnswerDialogRequest,
  deps: AnswerDeps,
): Promise<{ sent: true } | { error: string }> {
  const tmux = (...args: string[]) => deps.run('tmux', ['-L', deps.socket, ...args]);
  const screen = async () => (await tmux('capture-pane', '-p', '-t', paneId)).stdout;
  let keyTyped = false;
  try {
    const mode = (await tmux('display-message', '-p', '-t', paneId, '#{pane_in_mode}')).stdout.trim();
    if (mode === '1') return { error: 'The pane is in tmux copy mode. Leave it (q), then answer again.' };
    const dialog = deps.readDialog(await screen());
    if (!dialog) return { error: 'The dialog is gone: the agent went on, or it was answered.' };
    if (dialog.signature !== request.signature) return { error: 'The dialog changed. Look at it again, then answer.' };
    if (!dialog.answerable) return { error: 'AgentHive cannot answer this dialog. Answer it in its terminal.' };
    const text = request.text;
    if (text === undefined) {
      if (!dialog.options.some((option) => option.key === request.key)) return { error: 'This dialog has no such option.' };
    } else {
      if (request.key !== dialog.textKey) return { error: 'This option takes no text.' };
      if (dialog.kind === 'permission' && isPromptCommand(text)) {
        return { error: 'A text that starts with /, ! or # runs a command in claude. Start it another way.' };
      }
    }

    await tmux('send-keys', '-t', paneId, '-l', request.key);
    keyTyped = true;
    if (text === undefined) return { sent: true };

    let open = false;
    for (let waited = 0; !open && waited <= FIELD_WAIT_MS; waited += FIELD_POLL_MS) {
      await deps.sleep(FIELD_POLL_MS);
      open = deps.answerFieldOpen(await screen(), dialog);
    }
    if (!open) {
      return {
        error: dialog.kind === 'permission'
          ? 'claude got "No", but its prompt box did not show, so your text was not typed. Type it in its terminal.'
          : 'The answer field did not open, so your text was not typed. Answer in its terminal.',
      };
    }
    await tmux('send-keys', '-t', paneId, '-l', text);
    await deps.sleep(200);
    await tmux('send-keys', '-t', paneId, 'Enter');
    return { sent: true };
  } catch {
    return { error: keyTyped ? 'The pane closed after the key, so your text was not typed.' : 'The pane of this session closed' };
  }
}

/**
 * Keys that the browser terminal handles differently from xterm.js.
 *
 * WHY: xterm.js sends Shift+Enter as a plain Enter, so claude would submit
 * the prompt. Claude Code inserts a newline on Ctrl+J (LF) in every terminal,
 * so Shift+Enter sends that.
 */

/** The part of a KeyboardEvent the mapping reads. */
export interface KeyLike {
  type: string
  key: string
  /** The physical key, such as "KeyC"; it does not change with the keyboard layout */
  code: string
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
}

/**
 * True when the browser, not the terminal, must get the key.
 *
 * WHY: xterm.js sends F11 to the terminal and cancels the event, so the
 * browser cannot go full screen while the terminal has focus. Claude has no
 * use for F11.
 *
 * @param event - The keyboard event
 */
export function browserKeepsKey(event: Pick<KeyLike, 'key'>): boolean {
  return event.key === 'F11'
}

/**
 * True for Ctrl+Shift+C, the copy key of the browser terminal.
 *
 * WHY Ctrl+Shift+C: Ctrl+C must stay the interrupt of claude and the shell,
 * and xterm.js has no copy key of its own. It is the copy key of most Linux
 * terminals.
 * WHY also the key code: with a non-Latin keyboard layout, such as Hebrew,
 * event.key is not "c".
 *
 * @param event - The keyboard event
 */
export function isCopyKey(event: KeyLike): boolean {
  const ctrlShift = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey
  return ctrlShift && (event.key.toLowerCase() === 'c' || event.code === 'KeyC')
}

/**
 * The sequence to send instead of xterm.js's own, or null to let xterm.js handle the key.
 *
 * @param event - The keyboard event (keydown and keyup both arrive)
 */
export function overrideKeySequence(event: KeyLike): string | null {
  const plainShift = event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
  if (event.key === 'Enter' && plainShift) return '\n'
  return null
}

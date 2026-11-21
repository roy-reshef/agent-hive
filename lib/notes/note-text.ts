/**
 * Text helpers of the notes panel.
 */

/**
 * Add text selected in the terminal to the end of the note.
 *
 * WHAT: trailing spaces of each line and blank lines at the edges are cut
 * (a terminal pads lines with spaces to the screen width). The text starts on
 * a new line and ends with a line break, so the next addition starts on its
 * own line too.
 *
 * @param note      - Current note text
 * @param selection - Selected terminal text
 * @returns The new note; the same note when the selection holds no text
 */
export function appendSelection(note: string, selection: string): string {
  const text = selection
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '')
  if (text === '') return note
  const separator = note === '' || note.endsWith('\n') ? '' : '\n'
  return `${note}${separator}${text}\n`
}

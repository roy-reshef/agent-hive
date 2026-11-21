/**
 * Text Helpers
 *
 * @module ingest/text
 */

/** The longest one-line summary the Hive shows. */
const MAX_LINE = 60;

/**
 * The first non-empty line of a text, trimmed and cut to 60 characters.
 *
 * WHY: name plates and the hive log have room for one short line.
 *
 * @param text - Any text, such as a tool input or a session name
 */
export function shortLine(text: string): string {
  const line = text.split('\n').find((part) => part.trim())?.trim() ?? '';
  return line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 3)}...` : line;
}

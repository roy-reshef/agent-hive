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

/**
 * One Markdown line as plain text: no heading, quote or list mark, no bold
 * or inline code marks, and a link as its text.
 *
 * @param line - One trimmed line of Markdown
 */
function plainLine(line: string): string {
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^>\s?/, '')
    .replace(/^(?:[-*+]|\d+\.)\s+/, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .trim();
}

/**
 * The last sentences of a reply, as plain text.
 *
 * WHAT: drops code blocks, table rows and rules, strips the Markdown marks
 * (plainLine), splits each line into sentences and keeps the last `count`.
 * Sentences from one line stay on one line; a new line of the reply starts
 * a new line. A result longer than `maxChars` keeps its end, from the start
 * of a word, after "...".
 * WHY the end: a reply ends with its result or its question to you.
 * WHY no Markdown: the Message center shows it as a short text, not as a
 * document, and a table or a code block does not fit in a few lines.
 *
 * @param text     - The reply, in Markdown
 * @param count    - How many sentences to keep
 * @param maxChars - The most characters of the result
 * @returns The sentences, or '' when the reply has no text to show
 */
export function lastSentences(text: string, count: number, maxChars: number): string {
  const lines = text
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('|') && !/^([-*_])\1{2,}$/.test(line))
    .map(plainLine)
    .filter(Boolean);
  const sentences = lines.flatMap((line, index) => line.split(/(?<=[.!?])\s+/).map((sentence) => ({ sentence, index })));
  const kept = sentences.slice(-count);
  const joined = kept
    .map(({ sentence, index }, i) => (i === 0 ? '' : kept[i - 1].index === index ? ' ' : '\n') + sentence)
    .join('');
  if (joined.length <= maxChars) return joined;
  const end = joined.slice(joined.length - (maxChars - 3));
  const wordStart = end.search(/\s/);
  return `...${wordStart >= 0 ? end.slice(wordStart + 1) : end}`;
}

/**
 * URLs in the replay text.
 *
 * WHAT: finds web URLs in text that markdown does not turn into links (inline
 * code), and tells which links leave the dashboard.
 * WHY: claude often writes URLs inside `code`, and a link that opens in the
 * same tab takes you away from the session you read.
 */

/**
 * A web URL: http or https, up to a space or a quote. It does not end with
 * punctuation, so "see https://a.b/c." keeps the period out of the link.
 */
const URL_PATTERN = /https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]}]/g

/** A piece of text: plain, or a URL. */
export interface TextPart {
  text: string
  /** Set when the piece is a URL */
  url?: string
}

/**
 * Split text into plain pieces and URLs, in order.
 *
 * @param text - Any text
 * @returns The pieces; one plain piece when the text has no URL
 */
export function splitUrls(text: string): TextPart[] {
  const parts: TextPart[] = []
  let last = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) })
    parts.push({ text: match[0], url: match[0] })
    last = match.index + match[0].length
  }
  if (last < text.length || parts.length === 0) parts.push({ text: text.slice(last) })
  return parts
}

/**
 * Whether a link goes to another site, so it opens in a new tab.
 *
 * @param href - The link target
 */
export function isWebLink(href: string | undefined): boolean {
  return href !== undefined && /^https?:\/\//i.test(href)
}

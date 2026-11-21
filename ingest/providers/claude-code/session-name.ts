/**
 * Claude Code Session Name
 *
 * WHAT: derives a session's display name from its first real user prompt.
 *
 * @module ingest/providers/claude-code/session-name
 */

import type { TraceMessage } from '@/types/trace';

const SESSION_NAME_SCAN_LIMIT = 16 * 1024;

/**
 * The display name of a Claude Code session: its first real user prompt.
 *
 * WHAT: the first user message that is not Claude Code metadata (a slash
 * command without args, a local-command caveat or output, a skill header),
 * as one trimmed line of at most 80 characters. A slash command's args name
 * the session.
 * WHY here: these are Claude Code record formats. Sync calls this through
 * IngestProvider.sessionName and holds no provider rules.
 *
 * @param messages - Messages of a full parse, or of an append delta
 * @returns The name, or '' when no message names the session
 */
export function claudeSessionName(messages: TraceMessage[]): string {
  for (const message of messages) {
    if (message.role !== 'user') continue

    const candidate = deriveDisplayNameFromUserMessage(message.content)
    if (candidate) return candidate
  }

  return ''
}

function deriveDisplayNameFromUserMessage(content: string): string {
  const preview = boundedTrimmedPreview(content)
  if (!preview) return ''

  const lower = preview.toLowerCase()

  const commandArgs = extractTagContent(preview, lower, 'command-args')
  if (commandArgs) return truncateDisplayName(commandArgs)

  // Slash command with no args (e.g. /effort, /model) — skip, let loop find real user message
  if (lower.includes('<command-name>')) return ''

  const metadataPrefixes = [
    '<environment_context',
    '<security_context',
    '<local-command-caveat',
    '<local-command-stdout',
    '<command-message',
    'base directory for this skill:',
    '# context from my ide setup:',
  ]
  if (metadataPrefixes.some(prefix => lower.startsWith(prefix))) return ''

  const line = firstMeaningfulLine(preview)
  return line ? truncateDisplayName(line) : ''
}

function firstMeaningfulLine(content: string): string {
  const scanEnd = Math.min(content.length, SESSION_NAME_SCAN_LIMIT)
  let lineStart = 0

  for (let i = 0; i <= scanEnd; i++) {
    const isScanEnd = i === scanEnd
    const code = isScanEnd ? 10 : content.charCodeAt(i)
    if (!isScanEnd && code !== 10 && code !== 13) continue

    const line = trimSlice(content, lineStart, i)
    if (line) return line

    if (code === 13 && i + 1 < scanEnd && content.charCodeAt(i + 1) === 10) {
      i++
    }
    lineStart = i + 1
  }

  return ''
}

function boundedTrimmedPreview(content: string): string {
  const scanEnd = Math.min(content.length, SESSION_NAME_SCAN_LIMIT)
  let start = 0

  while (start < scanEnd && isWhitespaceCode(content.charCodeAt(start))) {
    start++
  }
  if (start >= scanEnd) return ''

  return trimSlice(content, start, scanEnd)
}

function extractTagContent(preview: string, lowerPreview: string, tag: string): string {
  const openTag = `<${tag}>`
  const closeTag = `</${tag}>`
  const openIdx = lowerPreview.indexOf(openTag)
  if (openIdx < 0) return ''

  const contentStart = openIdx + openTag.length
  const closeIdx = lowerPreview.indexOf(closeTag, contentStart)
  if (closeIdx < 0) return ''

  return trimSlice(preview, contentStart, closeIdx)
}

function trimSlice(content: string, start: number, end: number): string {
  while (start < end && isWhitespaceCode(content.charCodeAt(start))) {
    start++
  }
  while (end > start && isWhitespaceCode(content.charCodeAt(end - 1))) {
    end--
  }

  return content.slice(start, end)
}

function isWhitespaceCode(code: number): boolean {
  return isHorizontalWhitespaceCode(code) || code === 10 || code === 13
}

function isHorizontalWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 11 || code === 12 || code === 160
}

function truncateDisplayName(line: string): string {
  return line.length > 80 ? line.slice(0, 77) + '...' : line
}

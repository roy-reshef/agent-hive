/**
 * Hive palette: which app color token each tool family and MCP server uses.
 *
 * WHY shared: the 3D scene and the legend must show the same color for a
 * server. Both read the tokens from here; the scene resolves them from the
 * page's CSS, so light and dark themes both work. The profile colors are app
 * wide, in lib/profiles/profile-color.ts.
 */

import type { ToolFamily } from '@/types/hive'

export type ItemName = 'hammer' | 'brush' | 'book' | 'globe' | 'plug' | 'scroll' | 'horn' | 'wrench'

export interface FamilyStyle {
  /** CSS custom property with the family color. */
  token: string
  /** What the bee holds. */
  item: ItemName
}

/** Families and their items. Ask is the waiting state, so it has no item. */
export const FAMILY_STYLES: Record<Exclude<ToolFamily, 'Ask'>, FamilyStyle> = {
  Shell: { token: '--cat-cyan', item: 'hammer' },
  Edit: { token: '--cat-magenta', item: 'brush' },
  Read: { token: '--cat-blue', item: 'book' },
  Web: { token: '--cat-teal', item: 'globe' },
  MCP: { token: '--cat-violet', item: 'plug' },
  Skill: { token: '--cat-lime', item: 'scroll' },
  Agent: { token: '--cat-amber', item: 'horn' },
  Other: { token: '--cat-lavender', item: 'wrench' },
}

/** Style of a family; Ask falls back to Other (it never shows as an item). */
export function familyStyle(family: ToolFamily): FamilyStyle {
  return family === 'Ask' ? FAMILY_STYLES.Other : FAMILY_STYLES[family]
}

const SERVER_TOKENS = [
  '--cat-violet', '--cat-blue', '--cat-mint', '--cat-orchid', '--cat-cyan',
  '--cat-red', '--cat-orange', '--cat-green', '--cat-periwinkle', '--cat-magenta',
]

/**
 * Color token of an MCP server's flower.
 *
 * WHY a hash, not first-seen order: the scene and the legend pick the color
 * on their own and must agree, and a server keeps its color across visits.
 *
 * @param server - Short server name (datadog, atlassian)
 */
export function serverToken(server: string): string {
  let hash = 0
  for (const char of server) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return SERVER_TOKENS[hash % SERVER_TOKENS.length]
}

/** The bee states for the legend. */
export const STATE_LEGEND = [
  { key: 'thinking', label: 'Thinking: thought cloud', token: '--muted-foreground' },
  { key: 'tool', label: 'Tool: item in hands', token: '--accent' },
  { key: 'waiting', label: 'Needs you: "!" and glowing plate', token: '--status-warning' },
  { key: 'error', label: 'Tool error: red puff', token: '--destructive' },
  { key: 'skill', label: 'Skill loaded: crown and chip', token: '--cat-lime' },
  { key: 'honey', label: 'Honey: context fill, glows near compaction', token: '--cat-amber' },
  { key: 'worker', label: 'Small bee: a worker (subagent)', token: '--accent-dim' },
] as const

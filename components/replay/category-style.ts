/**
 * Label and color of a tool category in the replay (tool rows, inspector).
 *
 * WHY one map: the tool row and the inspector had their own maps, and the
 * inspector showed Task (and old Write rows) in grey. The keys are the stored
 * category values (types/trace.ts ToolCategory, plus 'Write' from older
 * parses); renaming them would need a reparse.
 */

export interface CategoryStyle {
  /** Text of the kind pill */
  label: string
  /** CSS color (a token) */
  color: string
}

const CATEGORY_STYLES: Record<string, CategoryStyle> = {
  Read:  { label: 'Read',  color: 'var(--cat-cyan)' },
  Edit:  { label: 'Edit',  color: 'var(--accent)' },
  Write: { label: 'Write', color: 'var(--cat-lime)' },
  Bash:  { label: 'Bash',  color: 'var(--cat-lavender)' },
  Grep:  { label: 'Grep',  color: 'var(--cat-cyan)' },
  Task:  { label: 'Task',  color: 'var(--cat-amber)' },
  Agent: { label: 'Agent', color: 'var(--cat-orchid)' },
  Other: { label: 'Tool',  color: 'var(--muted-foreground)' },
}

/**
 * Style of one tool category; an unknown category gets the Other style.
 *
 * @param category - The stored category of a tool call
 */
export function categoryStyle(category: string): CategoryStyle {
  return CATEGORY_STYLES[category] ?? CATEGORY_STYLES.Other
}

/**
 * Session cleanup rules of the settings page.
 *
 * WHAT: reads the days field of a profile: empty removes the value (Claude
 * Code's default again), a whole number in range sets it, anything else is
 * not valid and Save stays off.
 * WHY a pure function: the field and the Save button follow the same rule,
 * and a test can check it.
 */

/**
 * The value of a days field.
 *
 * @param text - The field text
 * @param min  - Fewest days
 * @param max  - Most days
 * @returns The days; null for an empty field; 'invalid' for anything else
 */
export function parseCleanupDays(text: string, min: number, max: number): number | null | 'invalid' {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^\d+$/.test(trimmed)) return 'invalid'
  const days = Number(trimmed)
  return days >= min && days <= max ? days : 'invalid'
}

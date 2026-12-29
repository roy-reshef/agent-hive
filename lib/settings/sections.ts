/**
 * Settings sections: the sections of the settings page, in display order.
 *
 * WHAT: the one list behind the section links and the section routes.
 * WHY a plain module: the section route (a server component) checks the id
 * against it, and the page (a client component) draws its links from it.
 */

export const SETTINGS_SECTIONS = [
  { id: 'notifications', title: 'Notifications' },
  { id: 'usage', title: 'Plan usage' },
  { id: 'cleanup', title: 'Session cleanup' },
  { id: 'automation', title: 'Automation' },
] as const

export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]['id']

/**
 * True when the id names a settings section.
 *
 * @param id - The section part of the URL
 */
export function isSettingsSection(id: string): id is SettingsSectionId {
  return SETTINGS_SECTIONS.some((section) => section.id === id)
}

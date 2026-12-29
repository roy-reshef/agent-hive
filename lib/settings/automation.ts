/**
 * Automation settings rules of the settings page.
 *
 * WHAT: the text of a field from a value and the value from the text, the
 * groups in page order and the agents apart, the warning of a limit above its
 * default or of a risky choice, the reason a setting has no effect, and the
 * label of a choice.
 * WHY pure functions: the field, Save and the warning follow the same rules,
 * and a test can check them. Ingest checks every value again.
 */

import type { AutomationSetting, AutomationValue } from '@/types/automation'

/**
 * The text a field shows for a value.
 *
 * @param value - The setting's value
 */
export function fieldText(value: AutomationValue): string {
  return String(value)
}

/**
 * The value of a field's text.
 *
 * WHAT: a number must be a plain number in the setting's range; a short text
 * is trimmed; a prompt and a tool list stay as written.
 *
 * @param setting - The setting
 * @param text    - The field text
 * @returns The value; 'invalid' when a number is not valid
 */
export function parseField(setting: AutomationSetting, text: string): AutomationValue | 'invalid' {
  if (setting.kind === 'text') return text.trim()
  if (setting.kind !== 'number') return text
  const trimmed = text.trim()
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return 'invalid'
  const value = Number(trimmed)
  return value >= (setting.min ?? 0) && value <= (setting.max ?? Number.MAX_SAFE_INTEGER) ? value : 'invalid'
}

/**
 * The warning of a limit above its default, or null.
 *
 * WHY: you can raise every limit, but a higher one lets the agents spend
 * more with no one watching, so the page says it.
 *
 * @param setting - The setting
 */
export function aboveDefaultText(setting: AutomationSetting): string | null {
  if (!setting.guard || typeof setting.value !== 'number' || typeof setting.default !== 'number') return null
  if (setting.value <= setting.default) return null
  return `Above the default of ${setting.default}${setting.unit ? ` ${setting.unit}` : ''}`
}

/**
 * The warning of the chosen value, or null.
 *
 * WHY: a choice such as bypassPermissions lets a stage run every tool with
 * no checks, so the page says it while that choice is the value.
 *
 * @param setting - The setting
 */
export function choiceWarning(setting: AutomationSetting): string | null {
  return setting.warnings?.[String(setting.value)] ?? null
}

/**
 * The reason a setting has no effect now, or null.
 *
 * WHY: a value that another value makes useless (the allowed tools when a
 * stage allows all tools, the amount when the cost cap is off) must not look
 * like it does something, so the page disables it and says why.
 *
 * @param setting  - The setting
 * @param settings - All settings of the profile, with their current values
 */
export function inactiveReason(setting: AutomationSetting, settings: AutomationSetting[]): string | null {
  const rule = setting.inactiveWhen
  if (!rule) return null
  return settings.find((each) => each.key === rule.key)?.value === rule.value ? rule.reason : null
}

/**
 * The warning a row shows, or null.
 *
 * WHAT: the warning of a risky choice, else the warning of a limit above its
 * default. WHY none on a setting that has no effect now: a warning about a
 * value that is not used is noise.
 *
 * @param setting  - The setting
 * @param settings - All settings of the profile, with their current values
 */
export function rowWarning(setting: AutomationSetting, settings: AutomationSetting[]): string | null {
  if (inactiveReason(setting, settings)) return null
  return choiceWarning(setting) ?? aboveDefaultText(setting)
}

/**
 * The settings in groups, in the order they come.
 *
 * @param settings - The settings, in page order
 */
export function groupSettings(settings: AutomationSetting[]): { group: string; settings: AutomationSetting[] }[] {
  const groups: { group: string; settings: AutomationSetting[] }[] = []
  for (const setting of settings) {
    const last = groups.at(-1)
    if (last?.group === setting.group) last.settings.push(setting)
    else groups.push({ group: setting.group, settings: [setting] })
  }
  return groups
}

/**
 * The page in two parts: the groups of the whole factory, then the groups of
 * the agents.
 *
 * WHY: the page shows the agents last, each in a part you open and close.
 *
 * @param settings - The settings, in page order
 */
export function splitSettings(settings: AutomationSetting[]): {
  factory: { group: string; settings: AutomationSetting[] }[]
  agents: { group: string; settings: AutomationSetting[] }[]
} {
  return {
    factory: groupSettings(settings.filter((setting) => !setting.agent)),
    agents: groupSettings(settings.filter((setting) => setting.agent)),
  }
}

/**
 * The label of a choice in a list.
 *
 * @param choice - A model or a permission mode; '' is the profile's own model
 */
export function choiceLabel(choice: string): string {
  if (choice === 'bypassPermissions') return 'Allow all tools, no checks (bypassPermissions)'
  return choice || "Profile's model"
}

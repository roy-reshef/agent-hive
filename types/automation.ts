/**
 * Automation settings (GET /api/v1/automation/settings/:profile, PUT and
 * DELETE .../:profile/:key).
 *
 * WHAT: the values that steer the software factory of one profile: the loop,
 * the prompt of each agent, the tools of each stage, the limits and the
 * approvals. The settings page shows and changes them; ingest keeps them.
 * WHY per profile: the connectors, the plan limits and the agents of a
 * profile are its own.
 */

/** The stages of a pipeline, in order. */
export const AUTOMATION_STAGES = ['sanitize', 'plan', 'code', 'review'] as const
export type AutomationStage = (typeof AUTOMATION_STAGES)[number]

/**
 * The permission modes a stage can use.
 *
 * WHY bypassPermissions is offered: the user can let a stage run every tool
 * with no checks. Deny rules still hold in that mode, so git push and the
 * denied secrets stay blocked.
 */
export const STAGE_PERMISSION_MODES = ['dontAsk', 'acceptEdits', 'plan', 'manual', 'auto', 'bypassPermissions'] as const

/** How the settings page shows a value and how ingest checks it. */
export type AutomationSettingKind = 'switch' | 'number' | 'text' | 'prompt' | 'tools' | 'model' | 'mode'

export type AutomationValue = boolean | number | string

/** One setting as the settings page shows it. */
export interface AutomationSetting {
  /** Stable id, such as "plan.prompt" */
  key: string
  /** The heading it shows under */
  group: string
  label: string
  note: string
  kind: AutomationSettingKind
  /** The first default; "Reset to default" sets it again */
  default: AutomationValue
  value: AutomationValue
  /** A number: the least and the most value */
  min?: number
  max?: number
  /** A number: the unit shown after it */
  unit?: string
  /** A limit: a value above the default shows a warning */
  guard?: boolean
  /** A model or a mode: the values to choose from; '' is the profile's own model */
  choices?: string[]
  /** A mode: the warning the page shows while a choice is the value, by choice */
  warnings?: Record<string, string>
  /**
   * The setting has no effect while the setting `key` has `value`. The page
   * then disables it and shows `reason`.
   */
  inactiveWhen?: { key: string; value: AutomationValue; reason: string }
  /**
   * True: the group is one agent, or the text that the stage agents share.
   * The page shows it as a part you open and close, in the Agents section.
   */
  agent?: boolean
}

/** The answer of GET .../automation/settings/:profile. */
export interface AutomationSettings {
  profile: string
  settings: AutomationSetting[]
}

/** The body of PUT .../automation/settings/:profile/:key. */
export interface AutomationSettingUpdate {
  value: AutomationValue
}

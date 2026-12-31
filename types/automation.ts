/**
 * Automation settings (GET /api/v1/automation/settings/:profile, PUT and
 * DELETE .../:profile/:key).
 *
 * WHAT: the values that steer the software factory of one profile: the loop,
 * the prompt of each agent, the tools of the loop agent and of each of its
 * agents, the limits and the approvals. The settings page shows and changes them; ingest keeps them.
 * WHY per profile: the connectors, the plan limits and the agents of a
 * profile are its own.
 */

/**
 * The agents of the loop agent of a work item, in the order they work. The
 * critic runs twice: as plan-critic on the plan, as code-critic on the commits.
 */
export const AUTOMATION_STAGES = ['sanitize', 'plan', 'code', 'critic'] as const
export type AutomationStage = (typeof AUTOMATION_STAGES)[number]

/**
 * The permission modes of the loop agent of a work item.
 *
 * WHY one mode for the whole item: in bypassPermissions, acceptEdits and auto
 * every subagent runs in the mode of its loop agent.
 * WHY bypassPermissions is offered: the user can let an item run every tool
 * with no checks. Deny rules still hold in that mode, so git push and the
 * denied secrets stay blocked.
 * WHY no plan mode: the coder could not change files.
 */
export const LOOP_PERMISSION_MODES = ['dontAsk', 'acceptEdits', 'manual', 'auto', 'bypassPermissions'] as const

/** A work item id: in its branch, its worktree folder and its tmux session name. */
export const FACTORY_ITEM_ID_REGEX = /^[A-Za-z0-9_-]{1,80}$/

/**
 * Where the plan of a work item is: none (no plan yet), open (it waits for
 * your approval), preparing (AgentHive makes its worktrees), ready (the coder
 * can start) or error (a worktree could not be made).
 */
export type FactoryPlanState = 'none' | 'open' | 'preparing' | 'ready' | 'error'

/** A repository of the plan of a work item. */
export interface FactoryRepoView {
  /** Its path in the work folder, such as app or team/app */
  path: string
  /** In the work folder, to clone, or new */
  kind: 'existing' | 'clone' | 'new'
  /** Its worktree is made */
  ready: boolean
  /** Why AgentHive could not make it */
  error?: string
  /** The command that AgentHive runs in its worktree after the coder, from the Checks list of the plan */
  check?: string
}

/** A rule that a lesson of a work item proposes for one of its agents; it waits for you. */
export interface FactoryRuleView {
  id: number
  /** The agent it is for: sanitizer, planner, coder or critic */
  agent: string
  rule: string
}

/**
 * A work item of the software factory, as the left bar and the session page
 * of its loop agent show it.
 */
export interface FactoryItemView {
  /** The item id (FACTORY_ITEM_ID_REGEX) */
  id: string
  /** The id that you or the tracker gave, such as RES-190; else the item id */
  key: string
  title: string
  plan: FactoryPlanState
  /** The repositories of its plan, in order */
  repos: FactoryRepoView[]
  /** The rules that its lessons propose and that wait for you */
  rules: FactoryRuleView[]
  /** The rounds of its loops: plan critic, code critic, and the checks that failed in a row */
  loops: { planCritic: number; codeCritic: number; checkFails: number }
}

/**
 * POST .../factory/items: start a work item in the work folder of the
 * profile. The answer is NewAgentResponse.
 */
export interface StartFactoryItemRequest {
  profile: string
  title: string
  /** The id from the tracker, such as RES-190; optional */
  key?: string
  /** A link to the item; optional */
  link?: string
  /** What to do; optional */
  details?: string
  /** The first pane size, in cells */
  cols?: number
  rows?: number
}

/**
 * The answer of POST .../factory/items/:id/approve-plan: AgentHive started to
 * make the worktrees of the plan. It tells the loop agent when they are ready.
 */
export interface ApprovePlanResponse {
  started: true
}

/** The body of POST .../factory/items/:id/rules/:ruleId: approve or reject a proposed rule. */
export interface DecideRuleRequest {
  decision: 'approve' | 'reject'
}

/** The answer of POST .../factory/items/:id/rules/:ruleId. */
export interface DecideRuleResponse {
  decided: 'approved' | 'rejected'
}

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
   * True: the group is one agent, or the text that the agents of an item share.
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

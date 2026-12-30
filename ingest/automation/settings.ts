/**
 * Automation settings: every value, switch and prompt of the software factory.
 *
 * WHAT: the one list of the settings, with the first default of each, the
 * check of a new value, and the values of a profile as the settings page
 * shows them.
 * WHY one list in ingest: nothing of the factory is hard coded. The code
 * holds only the first defaults, here, and the scheduler in ingest reads the
 * values with no browser open.
 *
 * @module ingest/automation/settings
 */

import { AGENT_MODELS } from '../../types/terminal.js';
import {
  AUTOMATION_STAGES,
  STAGE_PERMISSION_MODES,
  type AutomationSetting,
  type AutomationStage,
  type AutomationValue,
} from '../../types/automation.js';
import { STARTER_DIRECTIVES, STARTER_PROMPTS } from './starter-prompts.js';

/** Longest prompt. */
export const PROMPT_MAX_CHARS = 20_000;
/** Longest tool list. */
export const TOOLS_MAX_CHARS = 4_000;
/** Longest short text, such as the branch name. */
export const TEXT_MAX_CHARS = 300;

/** A setting without its value, plus the checks that only ingest needs. */
export interface AutomationSettingDef extends Omit<AutomationSetting, 'value'> {
  /** A number must be whole */
  integer?: boolean;
  /** A text: the reason it is not valid, or null */
  check?: (text: string) => string | null;
}

/**
 * One tool rule, as --allowedTools takes it: a name, and a specifier in
 * brackets, such as "Bash(git diff:*)" or "mcp__linear__get_issue".
 * WHY no "-" first: the runner passes each rule as a claude argument, and a
 * rule that starts with "-" would be read as an option.
 */
const TOOL_RULE = /^[A-Za-z0-9_*][A-Za-z0-9_*-]*(\([^()]+\))?$/;

/**
 * Deny rules for the secrets in the home folder: the other Claude profile and
 * the SSH keys.
 *
 * WHY: deny rules hold in every permission mode, also bypassPermissions. They
 * are only defaults, so the user can change them.
 */
const SECRET_READS = ['Read(~/.claude/**)', 'Read(~/.ssh/**)'];
const SECRET_EDITS = ['Edit(~/.claude/**)', 'Edit(~/.ssh/**)'];

/** The tools, permission mode and cost cap amount of each stage. */
const STAGE_DEFAULTS: Record<AutomationStage, { mode: string; allowed: string[]; denied: string[]; budget: number }> = {
  sanitize: { mode: 'dontAsk', allowed: ['Read', 'Grep', 'Glob'], denied: ['Edit', 'Write', 'NotebookEdit', 'Bash', ...SECRET_READS], budget: 1 },
  plan: {
    mode: 'dontAsk',
    allowed: ['Read', 'Grep', 'Glob', 'Bash(git log:*)', 'Bash(git diff:*)', 'Bash(git show:*)'],
    denied: ['Edit', 'Write', 'NotebookEdit', ...SECRET_READS],
    budget: 3,
  },
  code: {
    mode: 'acceptEdits',
    allowed: [
      'Read', 'Grep', 'Glob', 'Edit', 'Write',
      'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git add:*)', 'Bash(git commit:*)',
      'Bash(make check)', 'Bash(make test)', 'Bash(npm test:*)', 'Bash(pnpm test:*)',
    ],
    denied: [...SECRET_READS, ...SECRET_EDITS],
    budget: 10,
  },
  review: {
    mode: 'dontAsk',
    allowed: ['Read', 'Grep', 'Glob', 'Bash(git log:*)', 'Bash(git diff:*)', 'Bash(git show:*)'],
    denied: ['Edit', 'Write', 'NotebookEdit', ...SECRET_READS],
    budget: 3,
  },
};

/** The heading and the prompt note of each stage. */
const STAGE_TEXT: Record<AutomationStage, { group: string; note: string }> = {
  sanitize: {
    group: 'Sanitizer',
    note: 'Checks and cleans each work item, and pauses it when required info is missing. It answers: ready or not, what is missing, the clean item and the repository folder.',
  },
  plan: { group: 'Plan', note: 'Writes the plan for the item. It answers with the plan text.' },
  code: { group: 'Code', note: "Changes the code in the item's worktree and commits. It answers with a summary." },
  review: { group: 'Review', note: 'Reviews the commits. It answers: approved or not, and the findings.' },
};

/**
 * The settings of one stage agent: model, permission mode, tools, cost cap,
 * and its prompt last.
 *
 * @param stage - The stage
 */
function stageSettings(stage: AutomationStage): AutomationSettingDef[] {
  const { group, note } = STAGE_TEXT[stage];
  const defaults = STAGE_DEFAULTS[stage];
  const settings: Omit<AutomationSettingDef, 'group'>[] = [
    {
      key: `${stage}.model`, label: 'Model', note: "Empty: the model of the profile's own settings.",
      kind: 'model', default: '', choices: ['', ...AGENT_MODELS],
    },
    {
      key: `${stage}.permissionMode`, label: 'Permission mode',
      note: 'As --permission-mode. bypassPermissions runs every tool with no checks; only the denied tools still hold.',
      kind: 'mode', default: defaults.mode, choices: [...STAGE_PERMISSION_MODES],
      warnings: {
        bypassPermissions: 'Every tool and command runs with no check. Only the denied tools still hold.',
        ...(stage === 'code' && { plan: 'The code stage cannot change files in plan mode.' }),
      },
    },
    {
      key: `${stage}.allowedTools`, label: 'Allowed tools',
      note: 'One rule on each line, as --allowedTools, for example Bash(git diff:*). Add the tools of your connectors here.',
      kind: 'tools', default: defaults.allowed.join('\n'),
      inactiveWhen: { key: `${stage}.permissionMode`, value: 'bypassPermissions', reason: 'Not used: the permission mode allows all tools.' },
    },
    {
      key: `${stage}.disallowedTools`, label: 'Denied tools',
      note: 'One rule on each line, as --disallowedTools. Deny rules hold in every permission mode. git push is always denied.',
      kind: 'tools', default: defaults.denied.join('\n'),
    },
    {
      key: `${stage}.costCap`, label: 'Cost cap',
      note: 'On: the stage stops at the cost cap amount (--max-budget-usd). Off: no cost cap.',
      kind: 'switch', default: false,
    },
    {
      key: `${stage}.maxBudgetUsd`, label: 'Cost cap amount', note: 'The stage stops at this cost.',
      kind: 'number', default: defaults.budget, min: 0.1, max: 100, unit: 'USD', guard: true,
      inactiveWhen: { key: `${stage}.costCap`, value: false, reason: 'Not used: Cost cap is off.' },
    },
    { key: `${stage}.prompt`, label: 'Prompt', note, kind: 'prompt', default: STARTER_PROMPTS[stage] },
  ];
  return settings.map((setting) => ({ ...setting, group, agent: true }));
}

/**
 * The reason a branch name pattern is not valid, or null.
 *
 * @param text - The pattern
 */
function checkBranchPattern(text: string): string | null {
  if (!text.includes('{item}')) return 'The branch name needs {item}';
  return /^[A-Za-z0-9._/{}-]+$/.test(text) ? null : 'Use only letters, digits, ".", "_", "-", "/" and {item}';
}

/**
 * The reason a folder is not valid, or null.
 *
 * @param text - The folder
 */
function checkFolder(text: string): string | null {
  return text.startsWith('/') || text.startsWith('~/') ? null : 'Enter a full path, such as ~/.agenthive/worktrees';
}

/**
 * Every automation setting, in the order the settings page shows them: the
 * settings of the whole factory first, then the agents in the order they
 * run, each with its prompt last.
 */
export const AUTOMATION_SETTINGS: readonly AutomationSettingDef[] = [
  {
    key: 'enabled', group: 'Loop', label: 'Automation',
    note: 'Run the work agent on its interval, and start a pipeline for each new work item. Off: nothing starts by itself.',
    kind: 'switch', default: false,
  },
  {
    key: 'paused', group: 'Loop', label: 'Pause all',
    note: 'Stop the running stages of this profile, and start nothing new, until you turn this off.',
    kind: 'switch', default: false,
  },
  {
    key: 'limits.pipelines', group: 'Limits', label: 'Pipelines at once', note: 'More new items wait until a pipeline ends.',
    kind: 'number', default: 2, min: 1, max: 10, integer: true, guard: true,
  },
  {
    key: 'limits.usagePercent', group: 'Limits', label: 'Plan usage limit',
    note: 'No new stage starts while the 5-hour plan usage of this profile is above this.',
    kind: 'number', default: 70, min: 1, max: 100, unit: '%', integer: true, guard: true,
  },
  {
    key: 'limits.reviewRounds', group: 'Limits', label: 'Rounds of code and review',
    note: 'After this many rounds with no approval, the pipeline stops and asks you.',
    kind: 'number', default: 2, min: 1, max: 10, integer: true, guard: true,
  },
  {
    key: 'limits.stageMinutes', group: 'Limits', label: 'Time limit of a stage', note: 'A stage that runs longer stops.',
    kind: 'number', default: 60, min: 5, max: 600, unit: 'min', integer: true, guard: true,
  },
  {
    key: 'approvals.afterPlan', group: 'Approvals', label: 'Approve the plan',
    note: 'The pipeline waits for you after the plan, with a card in the Message center.',
    kind: 'switch', default: true,
  },
  {
    key: 'git.branchPattern', group: 'Git', label: 'Branch name', note: '{item} becomes the id of the work item.',
    kind: 'text', default: 'factory/{item}', check: checkBranchPattern,
  },
  {
    key: 'git.worktreeRoot', group: 'Git', label: 'Worktree folder',
    note: 'Each work item gets its own git worktree in a folder here.',
    kind: 'text', default: '~/.agenthive/worktrees', check: checkFolder,
  },
  {
    key: 'work.intervalMinutes', group: 'Work agent', label: 'Interval', note: 'Time between two runs of the work agent.',
    kind: 'number', default: 10, min: 1, max: 1440, unit: 'min', integer: true, agent: true,
  },
  {
    key: 'work.prompt', group: 'Work agent', label: 'Prompt',
    note: 'Where to look for work, and which items to take. The work agent uses the connectors and the permission rules of this profile. AgentHive does no filtering of its own: it only skips an item id that it already has. It answers with a list of items, each with an id, a title, a link and details.',
    kind: 'prompt', default: '', agent: true,
  },
  {
    key: 'directives', group: 'All stages', label: 'AgentHive directives',
    note: 'Added to the system prompt of the sanitizer, plan, code and review agents (--append-system-prompt).',
    kind: 'prompt', default: STARTER_DIRECTIVES, agent: true,
  },
  ...AUTOMATION_STAGES.flatMap(stageSettings),
];

const BY_KEY = new Map(AUTOMATION_SETTINGS.map((def) => [def.key, def]));

/**
 * The setting of a key, or undefined when no setting has it.
 *
 * @param key - The key from the URL
 */
export function automationSettingDef(key: string): AutomationSettingDef | undefined {
  return BY_KEY.get(key);
}

/**
 * The tool rules of a tool list: one rule on each line, blank lines left out.
 *
 * @param text - The list as the user wrote it
 */
export function toolRules(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/**
 * A new value of a setting, checked.
 *
 * WHAT: a switch takes true or false, a number its range, a model or a mode
 * one of its choices. A tool list keeps one rule on each line, without blank
 * lines. A short text is trimmed and checked by its own rule.
 * WHY ingest checks, not only the page: the stage runner passes these values
 * to claude, so a bad value must never reach the database.
 *
 * @param def - The setting
 * @param raw - The value from the request or the database
 * @returns The value to keep, or the reason it is refused
 */
export function parseAutomationValue(def: AutomationSettingDef, raw: unknown): { value: AutomationValue } | { error: string } {
  switch (def.kind) {
    case 'switch':
      return typeof raw === 'boolean' ? { value: raw } : { error: 'The value must be on or off' };
    case 'number': {
      const min = def.min ?? 0;
      const max = def.max ?? Number.MAX_SAFE_INTEGER;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return { error: 'Enter a number' };
      if (def.integer && !Number.isInteger(raw)) return { error: 'Enter a whole number' };
      return raw >= min && raw <= max ? { value: raw } : { error: `Enter a number from ${min} to ${max}` };
    }
    case 'model':
    case 'mode':
      return typeof raw === 'string' && (def.choices ?? []).includes(raw) ? { value: raw } : { error: 'Choose one of the values in the list' };
    case 'prompt':
      if (typeof raw !== 'string') return { error: 'The prompt must be text' };
      return raw.length <= PROMPT_MAX_CHARS ? { value: raw } : { error: `The prompt is longer than ${PROMPT_MAX_CHARS} characters` };
    case 'tools': {
      if (typeof raw !== 'string') return { error: 'The tool list must be text' };
      if (raw.length > TOOLS_MAX_CHARS) return { error: `The tool list is longer than ${TOOLS_MAX_CHARS} characters` };
      const rules = toolRules(raw);
      const bad = rules.find((rule) => !TOOL_RULE.test(rule));
      return bad ? { error: `Not a tool rule: ${bad}` } : { value: rules.join('\n') };
    }
    case 'text': {
      if (typeof raw !== 'string') return { error: 'The value must be text' };
      const text = raw.trim();
      if (!text) return { error: 'Enter a value' };
      if (text.length > TEXT_MAX_CHARS) return { error: `The value is longer than ${TEXT_MAX_CHARS} characters` };
      const reason = def.check?.(text) ?? null;
      return reason ? { error: reason } : { value: text };
    }
  }
}

/**
 * The value of each setting of a profile, by key: the stored value, or the
 * default.
 *
 * WHY: a stage takes this snapshot when it starts, and keeps it.
 *
 * @param stored - The stored values of the profile, by key
 */
export function automationValues(stored: ReadonlyMap<string, unknown>): Record<string, AutomationValue> {
  return Object.fromEntries(automationSettingViews(stored).map((view) => [view.key, view.value]));
}

/**
 * A setting without the checks that only ingest needs.
 *
 * @param def - The setting
 */
function viewOf(def: AutomationSettingDef): Omit<AutomationSetting, 'value'> {
  const view: Omit<AutomationSetting, 'value'> & Partial<Pick<AutomationSettingDef, 'integer' | 'check'>> = { ...def };
  delete view.integer;
  delete view.check;
  return view;
}

/**
 * The settings of a profile, as the settings page shows them.
 *
 * WHAT: each setting with its stored value, or its default when none is
 * stored. A stored value that is no longer valid (a setting's rules changed)
 * shows the default.
 *
 * @param stored - The stored values of the profile, by key
 */
export function automationSettingViews(stored: ReadonlyMap<string, unknown>): AutomationSetting[] {
  return AUTOMATION_SETTINGS.map((def) => {
    const parsed = stored.has(def.key) ? parseAutomationValue(def, stored.get(def.key)) : null;
    return { ...viewOf(def), value: parsed && 'value' in parsed ? parsed.value : def.default };
  });
}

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
  LOOP_PERMISSION_MODES,
  type AutomationSetting,
  type AutomationStage,
  type AutomationValue,
} from '../../types/automation.js';
import { STARTER_CODE_CRITERIA, STARTER_DIRECTIVES, STARTER_PLAN_CRITERIA, STARTER_PROMPTS } from './starter-prompts.js';
import { WORK_FOLDER } from './worktree.js';
import { CHECK_TIMEOUT_MAX_MINUTES } from './checks.js';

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
  /** A text: empty is a valid value, and means "not set" */
  optional?: boolean;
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
const SECRET_RULES = ['Read(~/.claude/**)', 'Read(~/.ssh/**)', 'Edit(~/.claude/**)', 'Edit(~/.ssh/**)'];

/**
 * The commands that the agents of an item run with no question in the
 * permission modes that ask: git without push, and the usual test commands.
 */
const LOOP_ALLOWED = [
  'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)', 'Bash(git add:*)', 'Bash(git commit:*)',
  'Bash(make check)', 'Bash(make test)', 'Bash(npm test:*)', 'Bash(pnpm test:*)',
];

/**
 * The tools and the turn limit of each agent of an item. No tools: every tool
 * of the loop agent.
 * WHY Bash only for the coder and the critic: the sanitizer and the planner
 * change no files, and Bash can. The critic runs git diff and the tests.
 */
const AGENT_DEFAULTS: Record<AutomationStage, { tools: string[]; maxTurns: number }> = {
  sanitize: { tools: ['Read', 'Grep', 'Glob', 'WebFetch'], maxTurns: 30 },
  plan: { tools: ['Read', 'Grep', 'Glob'], maxTurns: 50 },
  code: { tools: [], maxTurns: 200 },
  critic: { tools: ['Read', 'Grep', 'Glob', 'Bash'], maxTurns: 50 },
};

/** The heading and the prompt note of each agent of an item. */
const AGENT_TEXT: Record<AutomationStage, { group: string; note: string }> = {
  sanitize: {
    group: 'Sanitizer',
    note: 'Checks and cleans the work item. When required info is missing, it says what, and the loop agent asks you.',
  },
  plan: { group: 'Planner', note: 'Writes the plan of the item. It changes no files.' },
  code: { group: 'Coder', note: "Changes the code in the item's worktree and commits." },
  critic: {
    group: 'Critic',
    note: 'Checks the plan before you see it (plan-critic), and the commits after the checks pass (code-critic). Each round starts a new critic, so it does not grade its own earlier answer.',
  },
};

/**
 * The Learned rules setting of an agent: the rules that you approved from
 * the lessons of work items (see lessons.ts).
 *
 * @param prefix - The key prefix: a stage, or loop
 */
function learnedRulesSetting(prefix: AutomationStage | 'loop'): Omit<AutomationSettingDef, 'group'> {
  return {
    key: `${prefix}.learnedRules`, label: 'Learned rules',
    note: 'Rules that you approved from the lessons of work items, one on each line, with the item and the day they came from. AgentHive adds them below the prompt. Change or delete a line here.',
    kind: 'prompt', default: '',
  };
}

/** What the critic checks in a plan and in the commits, below its prompt. */
const CRITIC_CRITERIA: Omit<AutomationSettingDef, 'group'>[] = [
  {
    key: 'critic.planCriteria', label: 'Plan criteria',
    note: 'What the plan-critic checks in a plan, added below the prompt.', kind: 'prompt', default: STARTER_PLAN_CRITERIA,
  },
  {
    key: 'critic.codeCriteria', label: 'Code criteria',
    note: 'What the code-critic checks in the commits, added below the prompt.', kind: 'prompt', default: STARTER_CODE_CRITERIA,
  },
];

/**
 * The reason an agent's tool list is not valid, or null.
 *
 * WHY names only: a rule in brackets, such as Bash(git log:*), does not
 * limit the tool of an agent; the agent gets the whole tool. Rules work only
 * in the allowed and denied tools of the loop agent.
 *
 * @param text - The checked tool list, one rule on each line
 */
function checkToolNames(text: string): string | null {
  const rule = text.split('\n').find((line) => line.includes('('));
  return rule ? `Give tool names only, such as Bash, not ${rule}. Put rules in the allowed or denied tools of the loop agent.` : null;
}

/**
 * The settings of one agent of an item: model, tools, turn limit, its prompt,
 * the criteria of the critic, and its learned rules last.
 *
 * @param stage - The agent
 */
function stageSettings(stage: AutomationStage): AutomationSettingDef[] {
  const { group, note } = AGENT_TEXT[stage];
  const defaults = AGENT_DEFAULTS[stage];
  const settings: Omit<AutomationSettingDef, 'group'>[] = [
    {
      key: `${stage}.model`, label: 'Model', note: "Empty: the model of the profile's own settings.",
      kind: 'model', default: '', choices: ['', ...AGENT_MODELS],
    },
    {
      key: `${stage}.tools`, label: 'Tools',
      note: 'The tools this agent can use, one name on each line, such as Read or mcp__linear__get_issue. Empty: every tool of the loop agent.',
      kind: 'tools', default: defaults.tools.join('\n'), check: checkToolNames,
    },
    {
      key: `${stage}.maxTurns`, label: 'Turn limit', note: 'The agent stops after this many turns.',
      kind: 'number', default: defaults.maxTurns, min: 1, max: 1000, integer: true, guard: true,
    },
    { key: `${stage}.prompt`, label: 'Prompt', note, kind: 'prompt', default: STARTER_PROMPTS[stage] },
    ...(stage === 'critic' ? CRITIC_CRITERIA : []),
    learnedRulesSetting(stage),
  ];
  return settings.map((setting) => ({ ...setting, group, agent: true }));
}

/**
 * The settings of the loop agent: model, permission mode and tool rules of the
 * whole item, and its prompt last.
 */
const LOOP_SETTINGS: AutomationSettingDef[] = ([
  {
    key: 'loop.model', label: 'Model', note: "Empty: the model of the profile's own settings.",
    kind: 'model', default: '', choices: ['', ...AGENT_MODELS],
  },
  {
    key: 'loop.permissionMode', label: 'Permission mode',
    note: 'As --permission-mode, for the loop agent and all its agents: they run in its mode. bypassPermissions runs every tool with no checks; only the denied tools still hold.',
    kind: 'mode', default: 'acceptEdits', choices: [...LOOP_PERMISSION_MODES],
    warnings: { bypassPermissions: 'Every tool and command runs with no check. Only the denied tools still hold.' },
  },
  {
    key: 'loop.allowedTools', label: 'Allowed tools',
    note: 'One rule on each line, as --allowedTools, for example Bash(git diff:*). They hold for the loop agent and all its agents. Add the tools of your connectors here.',
    kind: 'tools', default: LOOP_ALLOWED.join('\n'),
    inactiveWhen: { key: 'loop.permissionMode', value: 'bypassPermissions', reason: 'Not used: the permission mode allows all tools.' },
  },
  {
    key: 'loop.disallowedTools', label: 'Denied tools',
    note: 'One rule on each line, as --disallowedTools. They hold for the loop agent and all its agents, in every permission mode. git push is always denied.',
    kind: 'tools', default: SECRET_RULES.join('\n'),
  },
  {
    key: 'loop.writeOnlyWorktree', label: 'Write only in the worktree',
    note: 'The file tools of the loop agent and its agents cannot write outside the worktree of the item, in every permission mode. Shell commands are not limited by this.',
    kind: 'switch', default: true,
  },
  {
    key: 'loop.prompt', label: 'Prompt',
    note: 'Runs the work item: it gives the work to its agents in turn, and it is the one agent that talks to you. It goes in the system prompt; the work item is the first prompt.',
    kind: 'prompt', default: STARTER_PROMPTS.loop,
  },
  learnedRulesSetting('loop'),
] satisfies Omit<AutomationSettingDef, 'group'>[]).map((setting) => ({ ...setting, group: 'Loop agent', agent: true }));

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
  return ['/', '~/'].some((start) => text.startsWith(start)) ? null : 'Enter a full path, or a path that starts with ~/';
}

/**
 * The reason a worktree folder is not valid, or null.
 *
 * @param text - The folder
 */
function checkWorktreeFolder(text: string): string | null {
  return text.startsWith(`${WORK_FOLDER}/`) || !checkFolder(text) ? null : `Enter a full path, or a path that starts with ~/ or ${WORK_FOLDER}/`;
}

/**
 * Every automation setting, in the order the settings page shows them: the
 * settings of the whole factory first, then the agents in the order they
 * run, each with its prompt and its learned rules last.
 */
export const AUTOMATION_SETTINGS: readonly AutomationSettingDef[] = [
  {
    key: 'enabled', group: 'Loop', label: 'Automation',
    note: 'Run the work agent on its interval, and start a loop agent for each new work item. Off: nothing starts by itself.',
    kind: 'switch', default: false,
  },
  {
    key: 'paused', group: 'Loop', label: 'Pause all',
    note: 'Start no new work item for this profile, until you turn this off.',
    kind: 'switch', default: false,
  },
  {
    key: 'limits.pipelines', group: 'Limits', label: 'Work items at once', note: 'No new work item starts while this many run.',
    kind: 'number', default: 2, min: 1, max: 10, integer: true, guard: true,
  },
  {
    key: 'limits.usagePercent', group: 'Limits', label: 'Plan usage limit',
    note: 'No new work item starts while the 5-hour plan usage of this profile is above this.',
    kind: 'number', default: 70, min: 1, max: 100, unit: '%', integer: true, guard: true,
  },
  {
    key: 'limits.planCriticRounds', group: 'Limits', label: 'Plan critic rounds',
    note: 'The plan-critic checks the plan at most this many times, before you see it. 0: no plan critic.',
    kind: 'number', default: 2, min: 0, max: 10, integer: true, guard: true,
  },
  {
    key: 'limits.checkFixTries', group: 'Limits', label: 'Check fix tries',
    note: 'The checks of the plan may fail this many times in a row. Then the loop agent stops and asks you.',
    kind: 'number', default: 3, min: 1, max: 10, integer: true, guard: true,
  },
  {
    key: 'limits.codeCriticRounds', group: 'Limits', label: 'Code critic rounds',
    note: 'The code-critic checks the commits at most this many times for one item. Then the loop agent stops and asks you.',
    kind: 'number', default: 3, min: 1, max: 10, integer: true, guard: true,
  },
  {
    key: 'limits.learnedRules', group: 'Limits', label: 'Learned rules of an agent',
    note: 'You can approve a proposed rule only while its agent has fewer learned rules than this.',
    kind: 'number', default: 20, min: 1, max: 100, integer: true, guard: true,
  },
  {
    key: 'checks.timeoutMinutes', group: 'Limits', label: 'Check time limit',
    note: `AgentHive stops a check command of a repository after this time, and counts it as failed. At most ${CHECK_TIMEOUT_MAX_MINUTES} minutes.`,
    kind: 'number', default: 10, min: 1, max: CHECK_TIMEOUT_MAX_MINUTES, unit: 'min', integer: true,
  },
  {
    key: 'approvals.afterPlan', group: 'Approvals', label: 'Approve the plan',
    note: 'The coder waits until you approve the plan, its repositories and their checks on the session page of the item. Off: a plan with only repositories of the work folder, no checks and no open questions goes on at once; a clone, a new repository, a check command or an open question still waits for you.',
    kind: 'switch', default: true,
  },
  {
    key: 'git.workFolder', group: 'Git', label: 'Work folder',
    note: 'The folder of your repositories for this profile. The planner reads the repositories in it, at most two levels down, and picks the ones that the work item changes. A repository that the plan needs and that is not here, AgentHive clones here after you approve the plan. Empty: work items cannot start.',
    kind: 'text', default: '', check: checkFolder, optional: true,
  },
  {
    key: 'git.branchPattern', group: 'Git', label: 'Branch name', note: '{item} becomes the id of the work item. Each repository of the item gets this branch.',
    kind: 'text', default: 'factory/{item}', check: checkBranchPattern,
  },
  {
    key: 'git.worktreeRoot', group: 'Git', label: 'Worktree folder',
    note: `Each work item gets a folder here, with its plan and a git worktree for each repository of the plan. ${WORK_FOLDER} is the work folder: there the item gets the same CLAUDE.md files of the folders above your repositories as your own sessions.`,
    kind: 'text', default: `${WORK_FOLDER}/.agenthive-worktrees`, check: checkWorktreeFolder,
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
  ...LOOP_SETTINGS,
  {
    key: 'directives', group: 'Directives', label: 'AgentHive directives',
    note: 'Added to the system prompt of the loop agent and of each of its agents. The work agent does not get them.',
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
 * lines, and a tool list with its own rule is checked by it too. A short text
 * is trimmed and checked by its own rule.
 * WHY ingest checks, not only the page: AgentHive passes these values to
 * claude, so a bad value must never reach the database.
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
      if (bad) return { error: `Not a tool rule: ${bad}` };
      const reason = def.check?.(rules.join('\n')) ?? null;
      return reason ? { error: reason } : { value: rules.join('\n') };
    }
    case 'text': {
      if (typeof raw !== 'string') return { error: 'The value must be text' };
      const text = raw.trim();
      if (!text) return def.optional ? { value: '' } : { error: 'Enter a value' };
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
 * WHY: a run takes this snapshot when it starts, and keeps it.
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
  const view: Omit<AutomationSetting, 'value'> & Partial<Pick<AutomationSettingDef, 'integer' | 'check' | 'optional'>> = { ...def };
  delete view.integer;
  delete view.check;
  delete view.optional;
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

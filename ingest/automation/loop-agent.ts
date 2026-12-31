/**
 * The loop agent of a work item: the one claude that runs the item.
 *
 * WHAT: from a snapshot of the automation settings, the extra claude
 * arguments of the loop agent (model, permission mode, tool rules, its prompt
 * and the directives in the system prompt, and its four agents as --agents),
 * the --settings with its hooks, its first prompt (the work item), and the id
 * and the tmux session name of a new item.
 * WHY one interactive claude in tmux: AgentHive shows it as it shows every
 * session: the left bar, the Hive with a worker bee for each agent, the
 * Message center and the terminal.
 * WHY subagents (--agents): the loop agent picks the next agent, and each
 * agent works in its own context with its own tools and turn limit.
 * WHY the tool rules on the loop agent: a rule in an agent's own tool list
 * does not limit it, but the rules of the session hold for all its agents.
 *
 * @module ingest/automation/loop-agent
 */

import path from 'path';
import { AUTOMATION_STAGES, type AutomationStage } from '../../types/automation.js';
import { hookSettings, shellQuote } from '../terminal/agent.js';
import { ALWAYS_DENIED, agentPrompt, settingText, type AutomationValues } from './run-args.js';
import { toolRules } from './settings.js';
import { itemSlug, type WorkRepo } from './worktree.js';

/** The name of each agent of an item, as the loop agent calls it (subagent_type). */
export const LOOP_AGENTS: Record<AutomationStage, string> = {
  sanitize: 'sanitizer',
  plan: 'planner',
  code: 'coder',
  review: 'reviewer',
};

/**
 * What the loop agent reads about each agent.
 * WHY fixed text: it only names the role; the loop agent's prompt, a
 * setting, says when to call which agent.
 */
const AGENT_DESCRIPTIONS: Record<AutomationStage, string> = {
  sanitize: 'Checks and cleans the work item, and says what is missing.',
  plan: 'Writes the implementation plan of the work item.',
  code: 'Changes the code of the work item and commits.',
  review: 'Reviews the commits of the work item.',
};

/** The tools that the gate hook of a loop agent sees (scripts/agenthive-gate.sh). */
export const GATE_MATCHER = 'Agent|Task|Bash|Edit|Write|NotebookEdit';

/** The start of the tmux session name of a loop agent. */
export const LOOP_TMUX_PREFIX = 'claude-factory-';

/** Longest single argument. WHY: Linux refuses an argument over 128 KiB (MAX_ARG_STRLEN). */
export const ARG_MAX_CHARS = 120_000;

/**
 * The --agents value: the four agents of an item, each with its prompt and
 * the directives, its tools, model and turn limit.
 *
 * @param values - The snapshot of the settings
 */
export function loopSubagents(values: AutomationValues): Record<string, Record<string, unknown>> {
  const directives = settingText(values, 'directives').trim();
  return Object.fromEntries(AUTOMATION_STAGES.map((stage) => {
    const tools = toolRules(settingText(values, `${stage}.tools`));
    const model = settingText(values, `${stage}.model`);
    return [LOOP_AGENTS[stage], {
      description: AGENT_DESCRIPTIONS[stage],
      prompt: [settingText(values, `${stage}.prompt`).trim(), directives].filter(Boolean).join('\n\n'),
      ...(tools.length > 0 && { tools }),
      ...(model && { model }),
      maxTurns: Number(values[`${stage}.maxTurns`]),
    }];
  }));
}

/**
 * The extra claude arguments of a loop agent.
 *
 * WHY no allowed tools in bypassPermissions: that mode does not read them.
 * WHY a Read rule for the work folder: the planner reads your repositories
 * and files there with no prompt. It is not a working folder (--add-dir), so
 * the file tools do not write there (see loopSettings): they write only in
 * the item folder, with its worktrees.
 *
 * @param values     - The snapshot of the settings
 * @param workFolder - The work folder of the profile, or null
 * @returns The arguments, or the reason they are too long
 */
export function loopAgentArgs(values: AutomationValues, workFolder: string | null = null): string[] | { error: string } {
  const mode = settingText(values, 'loop.permissionMode');
  const model = settingText(values, 'loop.model');
  const system = [settingText(values, 'directives').trim(), settingText(values, 'loop.prompt').trim()].filter(Boolean).join('\n\n');
  const allowed = mode === 'bypassPermissions'
    ? []
    : [...toolRules(settingText(values, 'loop.allowedTools')), ...(workFolder ? [`Read(/${workFolder}/**)`] : [])];
  const denied = [...toolRules(settingText(values, 'loop.disallowedTools')), ...ALWAYS_DENIED];
  const args = [
    '--permission-mode', mode,
    ...(model ? ['--model', model] : []),
    ...(system ? ['--append-system-prompt', system] : []),
    '--agents', JSON.stringify(loopSubagents(values)),
    ...(allowed.length > 0 ? ['--allowedTools', ...allowed] : []),
    '--disallowedTools', ...denied,
  ];
  return args.some((arg) => arg.length > ARG_MAX_CHARS)
    ? { error: 'The prompts of the agents are too long together. Make them shorter in Settings > Automation.' }
    : args;
}

/**
 * The --settings value of a loop agent: the SessionStart hook of every
 * AgentHive claude, the gate of its item, and the write block.
 *
 * WHY the write block (blockWritesOutsideWorkingDirectories): it holds in
 * every permission mode, bypassPermissions too, so the file tools change
 * only the item folder with its worktrees, not your checkouts or your work files.
 *
 * @param repoRoot          - The agenthive repo, which holds the hook scripts
 * @param gateUrl           - The gate route of the item in ingest
 * @param writeOnlyWorktree - The "Write only in the worktree" setting
 */
export function loopSettings(repoRoot: string, gateUrl: string, writeOnlyWorktree: boolean): string {
  const settings = JSON.parse(hookSettings(repoRoot)) as { hooks: Record<string, unknown>; permissions?: Record<string, unknown> };
  const command = `bash ${shellQuote(path.join(repoRoot, 'scripts', 'agenthive-gate.sh'))} ${shellQuote(gateUrl)}`;
  settings.hooks.PreToolUse = [{ matcher: GATE_MATCHER, hooks: [{ type: 'command', command, timeout: 30 }] }];
  if (writeOnlyWorktree) settings.permissions = { blockWritesOutsideWorkingDirectories: true };
  return JSON.stringify(settings);
}

/** What the loop agent gets as its first prompt. */
export interface ItemText {
  key: string;
  title: string;
  link: string;
  details: string;
  /** The work folder of the profile */
  workFolder: string;
  /** The plan file of the item, a full path */
  planFile: string;
  /** The repositories of the work folder */
  repos: readonly WorkRepo[];
}

/**
 * The first prompt of a loop agent: the work item, where it works, and the
 * repositories that the planner can choose from.
 *
 * @param item - The item, its work folder, plan file and the repositories there
 */
export function itemPrompt(item: ItemText): string {
  const head = [
    `Id: ${item.key}`,
    `Title: ${item.title}`,
    ...(item.link ? [`Link: ${item.link}`] : []),
    `Work folder (read only): ${item.workFolder}`,
    `Plan file: ${item.planFile}`,
  ].join('\n');
  const repos = item.repos.length > 0
    ? item.repos.map((repo) => `- ${repo.path}${repo.remote ? ` (${repo.remote})` : ''}`).join('\n')
    : 'None yet.';
  return agentPrompt('', [
    { heading: 'Work item', text: head },
    { heading: 'Repositories in the work folder', text: repos },
    { heading: 'Details', text: item.details },
  ]);
}

/**
 * The id of a new work item: its key or title as a slug, and a random end.
 *
 * WHY a random end: you can start the same ticket again, and each run gets its
 * own branch and worktree. WHY no ".": the id is in the tmux session name.
 *
 * @param keyOrTitle - The key, or the title when there is no key
 * @param random     - Four hex characters
 */
export function newItemId(keyOrTitle: string, random: string): string {
  const base = itemSlug(keyOrTitle).replace(/\./g, '-').slice(0, 60).replace(/-+$/, '');
  return `${base || 'item'}-${random}`;
}

/**
 * The tmux session name of the loop agent of an item.
 *
 * @param id - The item id
 */
export function loopTmuxName(id: string): string {
  return `${LOOP_TMUX_PREFIX}${id}`;
}

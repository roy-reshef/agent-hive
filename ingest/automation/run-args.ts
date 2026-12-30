/**
 * The command of one agent run: the claude arguments and the prompt.
 *
 * WHAT: from a snapshot of the automation settings, the arguments of a
 * headless claude: answer as JSON that matches the agent's schema, in its own
 * session, and for a stage its permission mode, tools, model, cost cap and the
 * AgentHive directives. The prompt is the agent's prompt with the work item,
 * the plan and the review findings below it.
 * WHY a snapshot: a stage that runs keeps the values it started with.
 * WHY git push is always denied: no agent pushes, and deny rules hold in every
 * permission mode, also bypassPermissions.
 * WHY the work agent gets only the schema: it uses the permission rules and
 * the model of the profile, and the directives are for the stages.
 *
 * @module ingest/automation/run-args
 */

import type { AutomationStage, AutomationValue } from '../../types/automation.js';
import { ANSWER_SCHEMAS, type AutomationAgent } from './answers.js';
import { toolRules } from './settings.js';

/** Denied in every run, whatever the settings say. */
export const ALWAYS_DENIED = ['Bash(git push:*)'];

/** The value of each automation setting, by key. */
export type AutomationValues = Readonly<Record<string, AutomationValue>>;

/** A part of the prompt below the agent's prompt, such as the work item. */
export interface PromptPart {
  heading: string;
  text: string;
}

/**
 * The text of a setting.
 *
 * @param values - The snapshot
 * @param key    - The setting
 */
function textOf(values: AutomationValues, key: string): string {
  const value = values[key];
  return value === undefined ? '' : String(value);
}

/**
 * The claude arguments of one run. The prompt goes to stdin.
 *
 * @param agent     - The agent
 * @param values    - The snapshot of the settings
 * @param sessionId - The session id of the run (a new UUID)
 */
export function agentArgs(agent: AutomationAgent, values: AutomationValues, sessionId: string): string[] {
  const common = ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(ANSWER_SCHEMAS[agent]), '--session-id', sessionId];
  if (agent === 'work') return [...common, '--disallowedTools', ...ALWAYS_DENIED];
  const stage: AutomationStage = agent;
  const mode = textOf(values, `${stage}.permissionMode`);
  const model = textOf(values, `${stage}.model`);
  const directives = textOf(values, 'directives').trim();
  const allowed = mode === 'bypassPermissions' ? [] : toolRules(textOf(values, `${stage}.allowedTools`));
  const denied = [...toolRules(textOf(values, `${stage}.disallowedTools`)), ...ALWAYS_DENIED];
  return [
    ...common,
    '--permission-mode', mode,
    ...(model ? ['--model', model] : []),
    ...(directives ? ['--append-system-prompt', directives] : []),
    ...(allowed.length > 0 ? ['--allowedTools', ...allowed] : []),
    '--disallowedTools', ...denied,
    ...(values[`${stage}.costCap`] === true ? ['--max-budget-usd', textOf(values, `${stage}.maxBudgetUsd`)] : []),
  ];
}

/**
 * The prompt of one run: the agent's prompt, then each part under its heading.
 *
 * WHY a part with no text is left out: an empty heading only adds noise.
 *
 * @param prompt - The agent's prompt from the settings
 * @param parts  - The work item, the plan, the review findings
 */
export function agentPrompt(prompt: string, parts: readonly PromptPart[]): string {
  const shown = parts.filter((part) => part.text.trim()).map((part) => `## ${part.heading}\n\n${part.text.trim()}`);
  return [prompt.trim(), ...shown].filter(Boolean).join('\n\n');
}

/**
 * The command of a work agent run, and the parts that every factory agent shares.
 *
 * WHAT: the arguments of the headless work agent (answer as JSON that matches
 * its schema, in its own session), the deny rule that every run gets, the
 * text of a setting, and a prompt with parts below it.
 * WHY git push is always denied: no agent pushes, and deny rules hold in every
 * permission mode, also bypassPermissions.
 * WHY the work agent gets only the schema: it uses the permission rules and
 * the model of the profile, and the directives are for the agents of an item.
 *
 * @module ingest/automation/run-args
 */

import type { AutomationValue } from '../../types/automation.js';
import { WORK_ANSWER_SCHEMA } from './answers.js';

/** Denied in every run, whatever the settings say. */
export const ALWAYS_DENIED = ['Bash(git push:*)'];

/** The value of each automation setting, by key. */
export type AutomationValues = Readonly<Record<string, AutomationValue>>;

/** A part of a prompt below its first text, such as the work item. */
export interface PromptPart {
  heading: string;
  text: string;
}

/**
 * The text of a setting; '' when it has none.
 *
 * @param values - The snapshot of the settings
 * @param key    - The setting
 */
export function settingText(values: AutomationValues, key: string): string {
  const value = values[key];
  return value === undefined ? '' : String(value);
}

/**
 * The claude arguments of one work agent run. The prompt goes to stdin.
 *
 * @param sessionId - The session id of the run (a new UUID)
 */
export function workAgentArgs(sessionId: string): string[] {
  return [
    '-p', '--output-format', 'json', '--json-schema', JSON.stringify(WORK_ANSWER_SCHEMA), '--session-id', sessionId,
    '--disallowedTools', ...ALWAYS_DENIED,
  ];
}

/**
 * A prompt: its first text, then each part under its heading.
 *
 * WHY a part with no text is left out: an empty heading only adds noise.
 *
 * @param prompt - The first text
 * @param parts  - The parts, such as the work item and its details
 */
export function agentPrompt(prompt: string, parts: readonly PromptPart[]): string {
  const shown = parts.filter((part) => part.text.trim()).map((part) => `## ${part.heading}\n\n${part.text.trim()}`);
  return [prompt.trim(), ...shown].filter(Boolean).join('\n\n');
}

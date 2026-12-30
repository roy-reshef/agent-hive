/**
 * The answers of the software factory agents.
 *
 * WHAT: the JSON schema of each agent's answer, which the runner gives claude
 * (--json-schema), and its TypeScript type.
 * WHY a schema and not a format in the prompt: the CLI checks the answer, so
 * the user can change every prompt and the pipeline can still read the answer.
 * WHY not a setting: the pipeline reads these fields, so they are the one
 * part of an agent that the user does not change.
 *
 * @module ingest/automation/answers
 */

import type { AutomationStage } from '../../types/automation.js';

/** The agents: the work agent, then the stages. */
export type AutomationAgent = 'work' | AutomationStage;

/** One work item that the work agent found. */
export interface WorkItem {
  id: string;
  title: string;
  link: string;
  details: string;
}

/** The answer of each agent. */
export interface AgentAnswers {
  work: { items: WorkItem[] };
  sanitize: { ready: boolean; missing: string[]; title: string; description: string; acceptanceCriteria: string[]; repository: string };
  plan: { plan: string };
  code: { summary: string };
  review: { approved: boolean; findings: string[] };
}

type JsonSchema = Record<string, unknown>;

/** A text field. */
const text = (description: string): JsonSchema => ({ type: 'string', description });
/** A list of texts. */
const texts = (description: string): JsonSchema => ({ type: 'array', items: { type: 'string' }, description });
/** A yes or no field. */
const flag = (description: string): JsonSchema => ({ type: 'boolean', description });

/**
 * An object with these fields, all required, and no other field.
 *
 * @param properties - The fields
 */
function object(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

/** The schema of each agent's answer. */
export const ANSWER_SCHEMAS: Record<AutomationAgent, JsonSchema> = {
  work: object({
    items: {
      type: 'array',
      description: 'The work items to take. Empty when there is no new work.',
      items: object({
        id: text('A stable id of the item, such as its tracker key'),
        title: text('The title of the item'),
        link: text('A link to the item, or an empty text'),
        details: text('What the item asks for'),
      }),
    },
  }),
  sanitize: object({
    ready: flag('True when a coding agent has all it needs'),
    missing: texts('What is missing, in words the author of the item understands. Empty when ready.'),
    title: text('A short title'),
    description: text('The description, without noise'),
    acceptanceCriteria: texts('The acceptance criteria'),
    repository: text('The repository to change, as a full local folder path. Empty when unknown.'),
  }),
  plan: object({ plan: text('The implementation plan') }),
  code: object({ summary: text('What you changed, and the tests you ran') }),
  review: object({
    approved: flag('True when the change is ready for a pull request'),
    findings: texts('One sentence for each change to make. Empty when approved.'),
  }),
};

/**
 * The answer of the work agent.
 *
 * WHAT: the JSON schema of the work agent's answer, which the runner gives
 * claude (--json-schema), and its TypeScript type.
 * WHY a schema and not a format in the prompt: the CLI checks the answer, so
 * the user can change the prompt and AgentHive can still read the answer.
 * WHY not a setting: AgentHive reads these fields, so they are the one part
 * of the agent that the user does not change.
 * WHY only the work agent: it is the one headless run. The agents of a work
 * item are subagents of its loop agent, and they answer it in words.
 *
 * @module ingest/automation/answers
 */

/** One work item that the work agent found. */
export interface WorkItem {
  id: string;
  title: string;
  link: string;
  details: string;
}

/** The answer of the work agent. */
export interface WorkAnswer {
  items: WorkItem[];
}

type JsonSchema = Record<string, unknown>;

/** A text field. */
const text = (description: string): JsonSchema => ({ type: 'string', description });

/**
 * An object with these fields, all required, and no other field.
 *
 * @param properties - The fields
 */
function object(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

/** The schema of the work agent's answer. */
export const WORK_ANSWER_SCHEMA: JsonSchema = object({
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
});

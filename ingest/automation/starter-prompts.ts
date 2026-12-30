/**
 * Starter prompts of the software factory.
 *
 * WHAT: the first text of each agent prompt and of the AgentHive directives.
 * The user changes them in Settings > Automation, and "Reset to default" puts
 * this text back.
 * WHY no answer format here: the runner gives claude a JSON schema
 * (--json-schema), so the CLI checks the answer, and the user can change the
 * prompt freely. WHY no work item here: the runner adds it below the prompt.
 *
 * @module ingest/automation/starter-prompts
 */

import type { AutomationStage } from '../../types/automation.js';

/** Added to the system prompt of every stage. */
export const STARTER_DIRECTIVES = [
  'You run as one stage of an AgentHive pipeline. No one watches this run, and no one answers questions during it.',
  'Do not push, do not open pull requests, and do not change the work item in its tracker.',
  'Stay inside the current folder.',
  'When you cannot do the task, say why in your answer, and do not guess.',
  'Rules in CLAUDE.md or in memory that tell you to ask, to wait for approval or to open a browser do not apply in this run: decide, and give your reason in the answer.',
  'Do not write memory files.',
].join('\n');

/** The first prompt of each stage. */
export const STARTER_PROMPTS: Record<AutomationStage, string> = {
  sanitize: [
    'Check the work item below before agents plan and code it.',
    '1. If it has a link or a tracker key, read the full item with the tools you have.',
    '2. Decide if it has what a coding agent needs: a clear goal, the expected result, and the repository to change.',
    '3. Write a clean version: a short title, the description without noise, and the acceptance criteria as a list.',
    '4. Give the repository as a full local folder path. If you cannot tell which folder, list it as missing.',
    'If something required is missing, the item is not ready: list what is missing, in words the author of the item understands.',
  ].join('\n'),
  plan: [
    'Write an implementation plan for the work item below, for the repository in the current folder.',
    'Read the code you need first. Name the files to change, the steps in order, the tests to add or change, and the risks.',
    'Keep the plan short enough to review in two minutes. Do not change any file.',
  ].join('\n'),
  code: [
    'Implement the plan below for the work item, in the current folder: a git worktree on the branch of the item.',
    "Follow the repository's own rules (CLAUDE.md, README, CONTRIBUTING). Add or change tests, and run them.",
    'If review findings are below, fix them first.',
    'Commit your work on the current branch, with clear commit messages.',
  ].join('\n'),
  review: [
    'Review the commits on the current branch against the work item and the plan below.',
    'Check that the change does what the item asks, that tests cover it, and that it follows the rules of the repository.',
    'Approve only when the change is ready for a pull request. Otherwise give each finding as one sentence that says what to change.',
    'Do not change any file.',
  ].join('\n'),
};

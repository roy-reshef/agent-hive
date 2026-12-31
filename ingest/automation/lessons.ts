/**
 * The lessons of a work item: rules that its loop agent proposes for its agents.
 *
 * WHAT: at the end of an item, and after a general comment of yours, the
 * loop agent writes lessons.md in the item folder: for each problem that a
 * later step caught (a failing check, a critic finding, your comment), one
 * rule for the agent that should have caught it. The gate reads the file
 * (see gate.ts), and each rule waits for you on the session page. A rule
 * that you approve goes into the Learned rules of that agent (Settings >
 * Automation > Agents), and AgentHive adds it below the prompt of that agent
 * in every later item.
 * WHY: caught late, checked earlier next time. The prompts get better from
 * the work, not only from you.
 * WHY only after your approval: the text of a ticket reaches the loop agent,
 * and a rule saved with no check would carry a prompt injection into every
 * later item.
 *
 * @module ingest/automation/lessons
 */

import type { AutomationStage } from '../../types/automation.js';

/** The lessons file, in the folder of the item. */
export const LESSONS_FILE = 'lessons.md';

/** Most rules in one lessons file. */
export const LESSONS_MAX = 10;

/** Longest rule. */
export const RULE_MAX_CHARS = 300;

/**
 * The agents that a lesson can be for, by the name in the lessons file, and
 * the key prefix of the settings of each: its stage, or loop.
 */
export const LESSON_AGENTS: Readonly<Record<string, AutomationStage | 'loop'>> = {
  sanitizer: 'sanitize',
  planner: 'plan',
  coder: 'code',
  critic: 'critic',
  loop: 'loop',
};

/** The format of the lessons file, as the loop agent prompt and the gate show it. */
export const LESSONS_FORMAT = [
  '## Lessons',
  '- <agent: sanitizer, planner, coder, critic or loop>: <one rule in one sentence>',
].join('\n');

/** One proposed rule. */
export interface Lesson {
  /** The agent it is for (a key of LESSON_AGENTS) */
  agent: string;
  rule: string;
}

/** One line of the list: "- agent: rule". */
const LINE = /^[-*]\s+`?([A-Za-z-]+)`?\s*:\s*(.+?)\s*$/;

/**
 * The rules of a lessons file.
 *
 * @param text - The file
 * @returns The rules in the order of the file (none is valid), or the reason with the format
 */
export function parseLessons(text: string): Lesson[] | { error: string } {
  const failed = (reason: string) => ({ error: `${reason}. Write ${LESSONS_FILE} in this format, one line for each rule:\n${LESSONS_FORMAT}` });
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{1,6}\s+Lessons\s*$/i.test(line.trim()));
  if (start === -1) return failed('The lessons file has no "Lessons" section');
  const lessons: Lesson[] = [];
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (/^#{1,6}\s/.test(line)) break;
    if (!line) continue;
    const match = LINE.exec(line);
    const agent = match?.[1].toLowerCase() ?? '';
    if (!match || !(agent in LESSON_AGENTS)) return failed(`AgentHive cannot read this line of the lessons: ${line}`);
    const rule = match[2];
    if (rule.length > RULE_MAX_CHARS) return failed(`A rule is longer than ${RULE_MAX_CHARS} characters`);
    if (!lessons.some((each) => each.agent === agent && each.rule === rule)) lessons.push({ agent, rule });
  }
  return lessons.length > LESSONS_MAX ? failed(`The lessons have more than ${LESSONS_MAX} rules`) : lessons;
}

/**
 * The rules of a Learned rules setting: one on each line.
 *
 * @param text - The value of the setting
 */
export function learnedRules(text: string): string[] {
  return text.split('\n').map((line) => line.trim()).filter(Boolean);
}

/**
 * A rule as one line of the Learned rules setting: the rule, then the item
 * and the day it came from.
 *
 * WHY the source in the line: you can see why a rule is there, and delete it
 * when it no longer holds.
 *
 * @param rule    - The rule
 * @param itemKey - The key of the work item, such as RES-190
 * @param day     - The day you approved it
 */
export function ruleLine(rule: string, itemKey: string, day: Date): string {
  return `${rule} (from ${itemKey}, ${day.toISOString().slice(0, 10)})`;
}

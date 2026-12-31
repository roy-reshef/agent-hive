/**
 * Lessons tests
 *
 * WHY: a rule of the lessons file goes into the prompt of an agent in every
 * later item, once you approve it. So AgentHive must read only the format it
 * names, only for the agents of an item, and keep each rule short.
 */

import { describe, expect, it } from 'vitest';
import { LESSONS_FORMAT, LESSONS_MAX, learnedRules, parseLessons, ruleLine } from './lessons.js';

describe('parseLessons', () => {
  it('reads one rule for each line, for each agent of an item, once', () => {
    const text = '# Lessons of RES-1\n\n## Lessons\n- coder: Run the tests.\n* `critic`: Check the proof tests.\n- Loop: Ask first.\n- coder: Run the tests.\n\n## Notes\n- coder: not a rule';
    expect(parseLessons(text)).toEqual([
      { agent: 'coder', rule: 'Run the tests.' },
      { agent: 'critic', rule: 'Check the proof tests.' },
      { agent: 'loop', rule: 'Ask first.' },
    ]);
    expect(parseLessons('## Lessons\n')).toEqual([]);
  });

  it('refuses a file with no section, an unknown agent, a long rule or too many rules, with the format', () => {
    for (const text of [
      'be nicer',
      '## Lessons\n- tester: x',
      '## Lessons\nRun the tests.',
      `## Lessons\n- coder: ${'x'.repeat(301)}`,
      `## Lessons\n${Array.from({ length: LESSONS_MAX + 1 }, (_, i) => `- coder: rule ${i}`).join('\n')}`,
    ]) {
      expect(parseLessons(text), text.slice(0, 30)).toEqual({ error: expect.stringContaining(LESSONS_FORMAT) });
    }
  });
});

describe('learnedRules and ruleLine', () => {
  it('reads one rule on each line, and writes a rule with its item and day', () => {
    expect(learnedRules(' A. \n\nB.\n')).toEqual(['A.', 'B.']);
    expect(ruleLine('Run the tests.', 'RES-1', new Date('2026-12-30T22:00:00.000Z'))).toBe('Run the tests. (from RES-1, 2026-12-30)');
  });
});

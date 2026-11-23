/**
 * Missions timeline turns: a prompt starts a stretch of work, a job notice
 * after the agent stopped starts one that is not yours, and a cron or /loop
 * prompt is not yours.
 */
import { describe, expect, it } from 'vitest';
import { turnSpans, type TimelineMessage } from './timeline';

const at = (minute: number) => `2026-11-22T12:${String(minute).padStart(2, '0')}:00.000Z`;
const prompt = (minute: number, text: string, self = false): TimelineMessage =>
  ({ role: 'user', real: true, self, tool: false, at: at(minute), text });
const reply = (minute: number, tool = false): TimelineMessage =>
  ({ role: 'assistant', real: false, self: false, tool, at: at(minute), text: null });
const result = (minute: number): TimelineMessage =>
  ({ role: 'tool_result', real: false, self: false, tool: false, at: at(minute), text: null });

describe('turnSpans', () => {
  it('runs a stretch from your prompt to its last message', () => {
    expect(turnSpans([prompt(0, ' fix the build '), reply(1, true), result(3), reply(4), prompt(10, 'again'), reply(12)], [])).toEqual([
      { start: at(0), end: at(4), byYou: true, text: 'fix the build' },
      { start: at(10), end: at(12), byYou: true, text: 'again' },
    ]);
  });

  it('starts a stretch that is not yours at a job notice after the agent stopped', () => {
    const notice = Date.parse(at(20));
    expect(turnSpans([prompt(0, 'start the CI watch'), reply(1, true), result(1), reply(2), reply(21, true), result(22), reply(23)], [notice])).toEqual([
      { start: at(0), end: at(2), byYou: true, text: 'start the CI watch' },
      { start: at(20), end: at(23), byYou: false, text: '' },
    ]);
  });

  it('keeps one stretch when the notice comes while the agent works', () => {
    // The last message before the notice is a tool result: the agent was not waiting.
    expect(turnSpans([prompt(0, 'go'), reply(1, true), result(5), reply(8)], [Date.parse(at(6))])).toEqual([
      { start: at(0), end: at(8), byYou: true, text: 'go' },
    ]);
  });

  it('marks a cron or /loop prompt as not yours, and skips messages before the first prompt', () => {
    expect(turnSpans([reply(0), prompt(5, 'check the deploy', true), reply(6)], [])).toEqual([
      { start: at(5), end: at(6), byYou: false, text: 'check the deploy' },
    ]);
  });
});

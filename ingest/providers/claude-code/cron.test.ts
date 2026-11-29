/**
 * Cron expression tests
 *
 * WHY: the Jobs tab shows the next run of each recurring cron from these
 * rules. A wrong rule shows a time when the cron does not run.
 */

import { describe, expect, it } from 'vitest';
import { nextCronMs, parseCron, type CronFields } from './cron';

/** parseCron for an expression the test knows is valid. */
const cron = (expression: string): CronFields => {
  const fields = parseCron(expression);
  if (!fields) throw new Error(`not valid: ${expression}`);
  return fields;
};
const sorted = (values: ReadonlySet<number>) => [...values].sort((a, b) => a - b);

describe('parseCron', () => {
  it('reads lists, ranges and steps', () => {
    expect(sorted(cron('4,19,34,49 * * * *').minutes)).toEqual([4, 19, 34, 49]);
    expect(sorted(cron('*/15 * * * *').minutes)).toEqual([0, 15, 30, 45]);
    expect(sorted(cron('* 1-5/2 * * *').hours)).toEqual([1, 3, 5]);
    // "n/step" runs from n to the highest value.
    expect(sorted(cron('5/20 * * * *').minutes)).toEqual([5, 25, 45]);
    expect(sorted(cron('* * * * *').hours)).toHaveLength(24);
  });

  it('reads Sunday as 0 or 7, and marks which day fields are set', () => {
    expect(sorted(cron('0 9 * * 5-7').weekdays)).toEqual([0, 5, 6]);
    expect(cron('0 9 * * 1-5')).toMatchObject({ daysSet: false, weekdaysSet: true });
    expect(cron('0 9 1 * *')).toMatchObject({ daysSet: true, weekdaysSet: false });
  });

  it('is null for an expression that is not a valid 5-field one', () => {
    for (const bad of ['* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8',
      '*/0 * * * *', '5-3 * * * *', 'a * * * *', '@daily', '0 9 * * MON']) {
      expect(parseCron(bad), bad).toBeNull();
    }
  });
});

describe('nextCronMs', () => {
  const at = (date: number, hour: number, minute: number, month = 10, year = 2026) =>
    new Date(year, month, date, hour, minute).getTime();

  it('gives the next matching minute, after the time given', () => {
    expect(nextCronMs(cron('27 */2 * * *'), at(29, 14, 30))).toBe(at(29, 16, 27));
    expect(nextCronMs(cron('4,19,34,49 * * * *'), at(29, 14, 30))).toBe(at(29, 14, 34));
    // A match at the exact time given, or earlier in its minute, does not count.
    expect(nextCronMs(cron('4,19,34,49 * * * *'), at(29, 14, 34))).toBe(at(29, 14, 49));
    expect(nextCronMs(cron('4,19,34,49 * * * *'), at(29, 14, 34) + 30_000)).toBe(at(29, 14, 49));
  });

  it('goes to the next day, month or year', () => {
    expect(nextCronMs(cron('7 * * * *'), at(29, 23, 30))).toBe(at(30, 0, 7));
    // Friday 27 Nov 2026 after 9: the next weekday is Monday the 30th.
    expect(nextCronMs(cron('0 9 * * 1-5'), at(27, 10, 0))).toBe(at(30, 9, 0));
    expect(nextCronMs(cron('0 0 1 1 *'), at(29, 14, 30))).toBe(at(1, 0, 0, 0, 2027));
  });

  it('runs on a day that matches either day field when both are set, as standard cron', () => {
    // Sunday the 29th: Monday the 30th matches the weekday, Tuesday 1 Dec the day.
    expect(nextCronMs(cron('0 9 1 * 1'), at(29, 14, 30))).toBe(at(30, 9, 0));
    expect(nextCronMs(cron('0 9 1 * 1'), at(30, 10, 0))).toBe(at(1, 9, 0, 11));
  });

  it('is null when the expression never matches', () => {
    expect(nextCronMs(cron('0 0 31 2 *'), at(29, 14, 30))).toBeNull();
  });
});

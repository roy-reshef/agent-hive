/**
 * Cron expressions
 *
 * WHAT: reads a standard 5-field cron expression (minute hour day-of-month
 * month day-of-week) and finds its next time in local time.
 * WHY: the Jobs tab shows when a recurring cron runs next. claude reads cron
 * in the user's time zone, and ingest runs on the same host, so local time
 * is claude's time.
 *
 * @module ingest/providers/claude-code/cron
 */

/** The values a cron expression matches, one set per field. */
export interface CronFields {
  minutes: ReadonlySet<number>;
  hours: ReadonlySet<number>;
  days: ReadonlySet<number>;
  months: ReadonlySet<number>;
  /** 0 is Sunday; the expression may also write Sunday as 7 */
  weekdays: ReadonlySet<number>;
  /** The day-of-month field is not "*" */
  daysSet: boolean;
  /** The day-of-week field is not "*" */
  weekdaysSet: boolean;
}

/** The lowest and highest value of each field, in field order. */
const LIMITS: ReadonlyArray<readonly [number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]];
/** One list item: "*", "5" or "1-5", each with an optional "/step". */
const ITEM = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/;
/** How far ahead nextCronMs looks: a year and a day, so a yearly time is found too. */
const SEARCH_MS = 367 * 24 * 60 * 60 * 1000;

/**
 * The values of one field, or null when the field is not valid.
 *
 * WHAT: a comma list of "*", "n" or "a-b", each with an optional "/step";
 * "n/step" runs from n to the highest value, as in standard cron.
 */
function fieldValues(field: string, [low, high]: readonly [number, number]): Set<number> | null {
  const values = new Set<number>();
  for (const item of field.split(',')) {
    const match = item.match(ITEM);
    if (!match) return null;
    const [, first, last, step] = match;
    const from = first === undefined ? low : Number(first);
    const to = first === undefined || (last === undefined && step !== undefined) ? high : Number(last ?? first);
    const by = step === undefined ? 1 : Number(step);
    if (from < low || to > high || from > to || by < 1) return null;
    for (let value = from; value <= to; value += by) values.add(value);
  }
  return values;
}

/**
 * The fields of a cron expression, or null when it is not a valid 5-field one.
 *
 * WHY no names (JAN, MON) or macros (@daily): the CronCreate tool shows only
 * numbers, and a null only hides the next run of that cron.
 *
 * @param cron - The expression, such as "27 *\/2 * * *"
 */
export function parseCron(cron: string): CronFields | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const sets = fields.map((field, i) => fieldValues(field, LIMITS[i]));
  if (sets.some((set) => set === null)) return null;
  const [minutes, hours, days, months, weekdays] = sets as Set<number>[];
  if (weekdays.delete(7)) weekdays.add(0);
  return { minutes, hours, days, months, weekdays, daysSet: fields[2] !== '*', weekdaysSet: fields[4] !== '*' };
}

/**
 * True when the cron runs on the day of a date.
 *
 * WHY "or" when both day fields are set: standard cron runs on a day that
 * matches either field, so "0 9 1 * 1" runs on the 1st and on each Monday.
 */
function dayMatches(cron: CronFields, date: Date): boolean {
  if (!cron.months.has(date.getMonth() + 1)) return false;
  const day = cron.days.has(date.getDate());
  const weekday = cron.weekdays.has(date.getDay());
  return cron.daysSet && cron.weekdaysSet ? day || weekday : day && weekday;
}

/**
 * The first minute after a time that the cron matches, in local time, or
 * null when there is none in the next year.
 *
 * WHAT: skips a whole day or hour that does not match, so a search takes at
 * most a few hundred steps.
 *
 * @param cron    - The parsed expression
 * @param afterMs - The time to look after; a match at this exact minute does not count
 */
export function nextCronMs(cron: CronFields, afterMs: number): number | null {
  const after = new Date(afterMs);
  let at = new Date(after.getFullYear(), after.getMonth(), after.getDate(), after.getHours(), after.getMinutes() + 1);
  while (at.getTime() <= afterMs + SEARCH_MS) {
    const [year, month, date, hour, minute] = [at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()];
    if (!dayMatches(cron, at)) at = new Date(year, month, date + 1);
    else if (!cron.hours.has(hour)) at = new Date(year, month, date, hour + 1);
    else if (!cron.minutes.has(minute) || at.getTime() <= afterMs) at = new Date(year, month, date, hour, minute + 1);
    else return at.getTime();
  }
  return null;
}

'use client'

/**
 * Header clock: the local time as HH:MM.
 *
 * WHY: in a full-screen browser the OS task bar and its clock are hidden.
 * WHY useSyncExternalStore: the server renders no time (it cannot know when
 * the page shows), so hydration never sees two different times; the browser
 * fills it in at once.
 */

import { useSyncExternalStore } from 'react'

const MINUTE_MS = 60_000

/**
 * Local time as 24-hour HH:MM.
 *
 * @param date - The time to show
 */
export function formatClock(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Milliseconds from a time to the start of the next minute.
 *
 * WHY: the clock must turn when the minute turns, not up to a minute late.
 * Every time zone offset is a whole number of minutes, so epoch minutes are
 * local minutes too.
 *
 * @param ms - Epoch milliseconds
 */
export function msToNextMinute(ms: number): number {
  return MINUTE_MS - (ms % MINUTE_MS)
}

/**
 * Call onChange at the start of each minute, and when the page shows again.
 *
 * WHY the visibility event: browsers slow down timers of hidden pages, so a
 * page that shows again could keep an old time until the late timer fires.
 *
 * @param onChange - Called when the time to show may have changed
 * @returns Stops the calls
 */
export function subscribeMinute(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    timer = setTimeout(() => {
      onChange()
      schedule()
    }, msToNextMinute(Date.now()))
  }
  schedule()
  document.addEventListener('visibilitychange', onChange)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onChange)
  }
}

const currentClock = () => formatClock(new Date())
const noClockOnServer = () => ''

/** The header clock. */
export function HeaderClock() {
  const time = useSyncExternalStore(subscribeMinute, currentClock, noClockOnServer)
  return (
    <time className="shell-clock num" dateTime={time} aria-label="Time">
      {time}
    </time>
  )
}

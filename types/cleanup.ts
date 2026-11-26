/**
 * Session cleanup settings (GET /api/v1/settings/cleanup, PUT .../:profile).
 *
 * WHAT: Claude Code deletes transcripts older than cleanupPeriodDays, set in
 * the settings.json of each profile. The settings page shows and sets it.
 * WHY: a longer value keeps sessions you may resume; AgentHive's index then
 * keeps them as long (see ingest/config/claude-cleanup.ts).
 */

/** One profile in the Session cleanup section. */
export interface ProfileCleanup {
  name: string
  /** Its settings.json, as ~/... in the home folder; '' when the profile has no known config dir */
  settingsPath: string
  /** cleanupPeriodDays in it; null when it sets none (Claude Code's default) */
  days: number | null
  /** Why its settings file cannot be read or written; absent when it can */
  error?: string
}

export interface CleanupSettings {
  profiles: ProfileCleanup[]
  /** The value of the managed policy: it wins over every profile; null when it sets none */
  managedDays: number | null
  /** Claude Code's value when no settings file sets one */
  claudeDefaultDays: number
  minDays: number
  maxDays: number
  /** How long the AgentHive index keeps sessions now: the longest profile value, at least baseIndexDays */
  indexDays: number
  /** INGEST_RETENTION_DAYS: the least the index keeps */
  baseIndexDays: number
}

/** The body of PUT .../settings/cleanup/:profile; null removes the value. */
export interface CleanupUpdate {
  days: number | null
}

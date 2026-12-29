/**
 * Automation settings storage.
 *
 * WHAT: the values a user changed in Settings > Automation, for each profile
 * (table automation_settings). A setting with no row has its default.
 * WHY only the changed values: "Reset to default" deletes the row, and a
 * default that changes in a new version reaches every user who kept it.
 * WHY JSON text: one column holds a switch, a number and a prompt.
 *
 * @module ingest/db/automation-settings
 */

import type Database from 'better-sqlite3';
import type { AutomationValue } from '../../types/automation.js';

/**
 * The stored values of a profile, by key.
 *
 * WHAT: a row whose text is not JSON is left out, so its setting shows its default.
 *
 * @param database - Open DB connection
 * @param profile  - Profile name
 */
export function readAutomationSettings(database: Database.Database, profile: string): Map<string, unknown> {
  const rows = database
    .prepare('SELECT key, value FROM automation_settings WHERE profile = ?')
    .all(profile) as { key: string; value: string }[];
  const values = new Map<string, unknown>();
  for (const row of rows) {
    try {
      values.set(row.key, JSON.parse(row.value));
    } catch {
      // Not JSON: the default shows.
    }
  }
  return values;
}

/**
 * Store a checked value of one setting.
 *
 * @param database - Open DB connection
 * @param profile  - Profile name
 * @param key      - Setting key
 * @param value    - The checked value
 * @param now      - Time of the change (tests pass a fixed one)
 */
export function writeAutomationSetting(
  database: Database.Database,
  profile: string,
  key: string,
  value: AutomationValue,
  now: Date = new Date(),
): void {
  database
    .prepare(
      `INSERT INTO automation_settings (profile, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (profile, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(profile, key, JSON.stringify(value), now.toISOString());
}

/**
 * Delete the stored value of one setting, so it has its default again.
 *
 * @param database - Open DB connection
 * @param profile  - Profile name
 * @param key      - Setting key
 */
export function resetAutomationSetting(database: Database.Database, profile: string, key: string): void {
  database.prepare('DELETE FROM automation_settings WHERE profile = ? AND key = ?').run(profile, key);
}

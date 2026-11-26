/**
 * Claude Code's transcript cleanup in each profile (cleanupPeriodDays).
 *
 * WHAT: reads and writes cleanupPeriodDays in the settings.json of a
 * profile's config dir, reads the value of the managed policy, and gives how
 * long the AgentHive index keeps sessions: the longest value of the
 * profiles, at least INGEST_RETENTION_DAYS.
 * WHY: Claude Code deletes transcripts older than cleanupPeriodDays (default
 * 30 days, minimum 1). The settings page sets it per profile, so you keep
 * sessions longer without editing files. The index follows: else the files
 * stay, but the pages drop the sessions after 30 days.
 * WHY the write keeps every other key and renames a temp file: settings.json
 * holds your hooks and permissions, and claude must never read half a file.
 * A settings.json that is a link stays a link: the write goes to its target.
 *
 * @module ingest/config/claude-cleanup
 */

import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import type { Profile } from './tool-dirs.js';

/** The settings key. */
export const CLEANUP_KEY = 'cleanupPeriodDays';
/** Claude Code's value when no settings file sets one. */
export const CLAUDE_DEFAULT_CLEANUP_DAYS = 30;
/** Claude Code refuses 0; no upper limit is documented, and 10 years is enough. */
export const CLEANUP_MIN_DAYS = 1;
export const CLEANUP_MAX_DAYS = 3650;
/** The managed policy file on Linux: its values win over every profile. */
export const MANAGED_SETTINGS_PATH = '/etc/claude-code/managed-settings.json';

/** True for a value the setting takes: whole days from CLEANUP_MIN_DAYS to CLEANUP_MAX_DAYS. */
export function isCleanupDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= CLEANUP_MIN_DAYS && value <= CLEANUP_MAX_DAYS;
}

/**
 * The settings.json of a profile: in its config dir, the parent of its
 * projects root. Null when the root is not named projects (no known config dir).
 *
 * @param profile - The profile
 */
export function profileSettingsPath(profile: Profile): string | null {
  const root = profile.root.replace(/\/+$/, '');
  return path.basename(root) === 'projects' ? path.join(path.dirname(root), 'settings.json') : null;
}

/** A settings file as an object, or why it cannot be one. A missing file is an empty object. */
function readSettingsObject(filePath: string): { settings: Record<string, unknown> } | { error: string } {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { settings: {} };
    return { error: 'The settings file cannot be read' };
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'The settings file is not a JSON object' };
    return { settings: parsed as Record<string, unknown> };
  } catch {
    return { error: 'The settings file is not valid JSON' };
  }
}

/**
 * The cleanupPeriodDays of a settings file; null when it sets none.
 *
 * @param filePath - The settings.json
 */
export function readCleanupDays(filePath: string): { days: number | null } | { error: string } {
  const read = readSettingsObject(filePath);
  if ('error' in read) return read;
  const value = read.settings[CLEANUP_KEY];
  return { days: typeof value === 'number' && Number.isInteger(value) ? value : null };
}

/**
 * Set or remove cleanupPeriodDays in a settings file, and keep every other key.
 *
 * @param filePath - The settings.json
 * @param days     - The new value; null removes the key (Claude Code's default again)
 */
export function writeCleanupDays(filePath: string, days: number | null): { days: number | null } | { error: string } {
  if (days !== null && !isCleanupDays(days)) {
    return { error: `The days must be a whole number from ${CLEANUP_MIN_DAYS} to ${CLEANUP_MAX_DAYS}` };
  }
  const read = readSettingsObject(filePath);
  if ('error' in read) return read;
  const next = { ...read.settings };
  if (days === null) delete next[CLEANUP_KEY];
  else next[CLEANUP_KEY] = days;

  const target = existsSync(filePath) ? realpathSync(filePath) : filePath;
  const temp = `${target}.agenthive-${process.pid}.tmp`;
  try {
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o644;
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode });
    renameSync(temp, target);
  } catch {
    rmSync(temp, { force: true });
    return { error: 'The settings file cannot be written' };
  }
  return { days };
}

/**
 * The cleanupPeriodDays of the managed policy; null when it sets none or cannot be read.
 *
 * @param filePath - The managed settings file
 */
export function managedCleanupDays(filePath: string = MANAGED_SETTINGS_PATH): number | null {
  const read = readCleanupDays(filePath);
  return 'error' in read ? null : read.days;
}

/**
 * How long the AgentHive index keeps sessions: the longest cleanupPeriodDays
 * of the profiles, at least the configured retention.
 *
 * @param baseDays - INGEST_RETENTION_DAYS
 * @param profiles - The profiles of the provider
 */
export function indexRetentionDays(baseDays: number, profiles: readonly Profile[]): number {
  const days = profiles.map((profile) => {
    const settingsPath = profileSettingsPath(profile);
    const read = settingsPath ? readCleanupDays(settingsPath) : null;
    return read && !('error' in read) ? read.days ?? 0 : 0;
  });
  return Math.max(baseDays, ...days);
}

/**
 * Session cleanup settings API.
 *
 *   GET /api/v1/settings/cleanup            each profile's cleanupPeriodDays (CleanupSettings)
 *   PUT /api/v1/settings/cleanup/:profile   set or remove it (CleanupUpdate -> ProfileCleanup)
 *
 * WHAT: the Session cleanup section of the settings page. The write goes to
 * the settings.json of the profile's config dir (config/claude-cleanup.ts).
 * WHY the profile comes from the URL as a name only: the path of the file is
 * the server's, from the served profiles; the browser cannot choose a file.
 * WHY no control token: no agent gets keys. The BFF lets only the
 * dashboard's own page through.
 *
 * @module ingest/api/cleanup-settings
 */

import { Hono } from 'hono';
import { homedir } from 'os';
import { getConfig } from '../config/index.js';
import {
  CLAUDE_DEFAULT_CLEANUP_DAYS,
  CLEANUP_MAX_DAYS,
  CLEANUP_MIN_DAYS,
  MANAGED_SETTINGS_PATH,
  indexRetentionDays,
  isCleanupDays,
  managedCleanupDays,
  profileSettingsPath,
  readCleanupDays,
  writeCleanupDays,
} from '../config/claude-cleanup.js';
import type { Profile } from '../config/tool-dirs.js';
import type { CleanupSettings, ProfileCleanup } from '../../types/cleanup.js';

/** What the routes need. Tests pass temp folders. */
export interface CleanupDeps {
  /** The profiles of Claude Code */
  profiles: () => Profile[];
  /** INGEST_RETENTION_DAYS */
  baseDays: () => number;
  /** The managed policy file */
  managedPath: string;
  /** The home folder, to show paths as ~/... */
  home: string;
}

/** The deps of the running service. */
export function defaultCleanupDeps(): CleanupDeps {
  return {
    profiles: () => getConfig().profiles.get('claude-code') ?? [],
    baseDays: () => getConfig().retentionDays,
    managedPath: MANAGED_SETTINGS_PATH,
    home: homedir(),
  };
}

/**
 * One profile as the page shows it.
 *
 * @param profile - The profile
 * @param home    - The home folder
 */
function profileCleanup(profile: Profile, home: string): ProfileCleanup {
  const settingsPath = profileSettingsPath(profile);
  if (!settingsPath) return { name: profile.name, settingsPath: '', days: null, error: 'The profile has no known config folder' };
  const shown = home && settingsPath.startsWith(`${home}/`) ? `~/${settingsPath.slice(home.length + 1)}` : settingsPath;
  const read = readCleanupDays(settingsPath);
  return 'error' in read
    ? { name: profile.name, settingsPath: shown, days: null, error: read.error }
    : { name: profile.name, settingsPath: shown, days: read.days };
}

/**
 * The cleanup settings routes.
 *
 * @param deps - Profiles, configured retention, managed file, home folder
 */
export function createCleanupSettingsRoutes(deps: CleanupDeps): Hono {
  const routes = new Hono();

  routes.get('/api/v1/settings/cleanup', (c) => {
    const profiles = deps.profiles();
    const body: CleanupSettings = {
      profiles: profiles.map((profile) => profileCleanup(profile, deps.home)),
      managedDays: managedCleanupDays(deps.managedPath),
      claudeDefaultDays: CLAUDE_DEFAULT_CLEANUP_DAYS,
      minDays: CLEANUP_MIN_DAYS,
      maxDays: CLEANUP_MAX_DAYS,
      indexDays: indexRetentionDays(deps.baseDays(), profiles),
      baseIndexDays: deps.baseDays(),
    };
    return c.json(body);
  });

  routes.put('/api/v1/settings/cleanup/:profile', async (c) => {
    const body = await c.req.json().catch(() => null) as { days?: unknown } | null;
    const days = body?.days;
    if (days !== null && !isCleanupDays(days)) {
      return c.json({ error: `The days must be a whole number from ${CLEANUP_MIN_DAYS} to ${CLEANUP_MAX_DAYS}` }, 400);
    }
    const profile = deps.profiles().find((each) => each.name === c.req.param('profile'));
    if (!profile) return c.json({ error: 'Unknown profile' }, 404);
    const settingsPath = profileSettingsPath(profile);
    if (!settingsPath) return c.json({ error: 'The profile has no known config folder' }, 409);
    const written = writeCleanupDays(settingsPath, days);
    if ('error' in written) return c.json({ error: written.error }, 409);
    return c.json(profileCleanup(profile, deps.home));
  });

  return routes;
}

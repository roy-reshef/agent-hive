/**
 * Profiles API and filter
 *
 * A profile is a named sessions root (see resolveProfiles in
 * ingest/config/tool-dirs.ts), such as `personal` -> ~/.claude-personal/projects.
 *
 * WHY path based: a session belongs to the profile whose root contains its
 * file. Filtering on sessions.file_path needs no DB column, no migration and
 * no backfill, and stays correct when a profile is renamed in config.
 *
 * @module ingest/api/profiles
 */

import { Hono } from 'hono';
import { getConfig } from '../config';
import type { Profile } from '../config/tool-dirs';

export const profilesRoutes = new Hono();

/** All configured profiles of every provider, in config order. */
export function listProfiles(): Profile[] {
  return [...getConfig().profiles.values()].flat();
}

function rootPrefix(root: string): string {
  return root.endsWith('/') ? root : `${root}/`;
}

/**
 * Name of the profile whose root contains a session file.
 *
 * @param filePath - The session's file path (sessions.file_path)
 * @param profiles - Profiles to match (default: the configured ones)
 * @returns The profile name, or undefined when no root contains the file
 */
export function profileOfPath(
  filePath: string | null | undefined,
  profiles: Profile[] = listProfiles(),
): string | undefined {
  if (!filePath) return undefined;
  // Longest root first, so a nested root wins over its parent.
  const match = [...profiles]
    .sort((a, b) => b.root.length - a.root.length)
    .find((p) => filePath.startsWith(rootPrefix(p.root)));
  return match?.name;
}

export interface ProfileFilter {
  sql: string;
  params: string[];
}

/**
 * SQL condition that keeps only rows of sessions in one profile.
 *
 * @param profile - Value of the `profile` query param; empty means every profile
 * @param sessionIdExpr - SQL expression with the row's session id, such as `s.id` or `std.session_id`
 * @param profiles - Profiles to match (default: the configured ones)
 * @returns null when there is no filter, 'unknown' when no profile has that name
 */
export function profileFilter(
  profile: string | undefined,
  sessionIdExpr: string,
  profiles: Profile[] = listProfiles(),
): ProfileFilter | null | 'unknown' {
  if (!profile) return null;
  const roots = profiles.filter((p) => p.name === profile).map((p) => rootPrefix(p.root));
  if (roots.length === 0) return 'unknown';
  // instr(...) = 1 is "starts with" without LIKE wildcards in paths.
  const match = roots.map(() => 'instr(file_path, ?) = 1').join(' OR ');
  return {
    sql: `${sessionIdExpr} IN (SELECT id FROM sessions WHERE ${match})`,
    params: roots,
  };
}

/** Error body for an unknown `profile` query param. */
export const UNKNOWN_PROFILE_ERROR = { error: 'Unknown profile parameter' };

profilesRoutes.get('/api/v1/profiles', (c) => {
  const names = [...new Set(listProfiles().map((p) => p.name))];
  return c.json({ profiles: names.map((name) => ({ name })) });
});

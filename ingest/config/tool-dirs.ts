/**
 * Tool Directory Registry
 *
 * WHAT: the sessions roots of each provider. The profiles env var
 * (CLAUDE_PROFILES) sets them; without it, the built-in default roots apply.
 *
 * Every root belongs to a named profile. WHY: one machine can have several
 * Claude Code accounts (config dirs); the UI filters sessions by profile.
 */

import * as path from 'path';
import * as os from 'os';
import { TRACE_SOURCES } from '@/types/trace';
import type { SourceToolId } from '@/lib/agent-tools/types';
import { PROVIDERS } from '../providers';
import type { ProviderDirs } from '../providers/types';

export interface ToolDirDef extends ProviderDirs {
  type: SourceToolId;
  displayName: string;
}

/** One entry per provider, built from each provider's `dirs`. */
export const TOOL_DIR_REGISTRY: ToolDirDef[] = TRACE_SOURCES.map((id) => ({
  type: id,
  displayName: PROVIDERS[id].displayName,
  ...PROVIDERS[id].dirs,
}));

/** A named sessions root, such as `personal` -> `~/.claude-personal/projects`. */
export interface Profile {
  name: string;
  root: string;
}

/**
 * Derive a profile name from a sessions root.
 *
 * WHY: roots set without names (the default, or a CLAUDE_PROFILES entry
 * without `name=`) still need a name for the UI. `~/.claude-personal/projects` gives
 * `personal`, `~/.claude/projects` gives `default`, `/data/work` gives `work`.
 *
 * @param root - Absolute sessions root
 * @param subdir - The provider's sessions subdir (`projects`), skipped when it ends the path
 */
export function profileNameFromRoot(root: string, subdir = 'projects'): string {
  const trimmed = root.replace(/\/+$/, '');
  const dir = path.basename(trimmed) === subdir ? path.dirname(trimmed) : trimmed;
  const base = path.basename(dir).replace(/^\.+/, '').replace(/^claude-/, '');
  return base === '' || base === 'claude' ? 'default' : base;
}

/**
 * Parse a profiles env var: `name=dir,name=dir`. An entry without `=` gets a derived name.
 *
 * @param value - Env var value
 * @param home - Home dir, for `~/` and relative dirs
 * @returns Profile name and profile dir (not yet joined with the sessions subdir)
 */
export function parseProfilesEnv(value: string, home: string): Array<{ name: string; dir: string }> {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const eq = entry.indexOf('=');
      const rawDir = eq === -1 ? entry : entry.slice(eq + 1).trim();
      const dir = expandHome(rawDir, home);
      const name = eq === -1 ? profileNameFromRoot(dir, '') : entry.slice(0, eq).trim();
      return { name, dir };
    });
}

function expandHome(p: string, home: string): string {
  if (p === '~') return home;
  if (p.startsWith('~/')) return path.join(home, p.slice(2));
  return path.isAbsolute(p) ? p : path.join(home, p);
}

/** Make names unique by adding -2, -3 ... to repeats, so every profile can be selected. */
function uniqueNames(profiles: Profile[]): Profile[] {
  const seen = new Map<string, number>();
  return profiles.map((p) => {
    const n = (seen.get(p.name) ?? 0) + 1;
    seen.set(p.name, n);
    return n === 1 ? p : { ...p, name: `${p.name}-${n}` };
  });
}

/**
 * Resolve the named profiles of every provider.
 *
 * WHAT: the profiles env var (CLAUDE_PROFILES, `name=dir,...`), each dir joined
 * with the provider's sessions subdir; without it, the built-in default roots,
 * named by profileNameFromRoot().
 *
 * WHY one source: `agenthive serve` always sets CLAUDE_PROFILES, so a second
 * way to set the roots was never used.
 */
export function resolveProfiles(): Map<SourceToolId, Profile[]> {
  const home = os.homedir();
  const result = new Map<SourceToolId, Profile[]>();

  for (const def of TOOL_DIR_REGISTRY) {
    const spec = def.profiles;
    const envVal = spec ? process.env[spec.envVar] : undefined;
    const named = spec && envVal ? parseProfilesEnv(envVal, home) : [];
    const profiles = spec && named.length > 0
      ? named.map(({ name, dir }) => ({ name, root: path.join(dir, spec.subdir) }))
      : def.defaultDirs.map((dir) => {
          const root = path.join(home, dir);
          return { name: profileNameFromRoot(root, spec?.subdir), root };
        });
    result.set(def.type, uniqueNames(profiles));
  }

  return result;
}

/**
 * Claude Code Project Path
 *
 * WHAT: the fallback project name of a Claude session file, from its
 * `<root>/<encoded-cwd>/` directory.
 *
 * @module ingest/providers/claude-code/project-path
 */

import * as fs from 'fs';
import * as path from 'path';
import { isWithinRoot } from '../jsonl-discovery';

/** Cache of encoded dir name -> decoded absolute path (or null if not found). */
const projectPathCache = new Map<string, string | null>();

/**
 * Get the project path from a Claude session file path.
 *
 * WHAT: takes the first directory under the configured root that holds the
 * file (`<root>/<encoded-cwd>/...`) and decodes it by probing the disk.
 * WHY: sync uses this only as a fallback, when the session records no cwd.
 * When the decoded path does not exist on this machine (for example a
 * project dir that was deleted), it returns the encoded dir name: exact, unlike a guess that turns every '-' into '/'.
 *
 * @param filePath - Absolute path of a session file
 * @param roots    - Configured Claude projects roots
 * @returns The decoded project directory, the encoded dir name, or 'default'
 *          when the file is not inside a project dir of a root
 */
export function claudeProjectFromPath(filePath: string, roots: string[]): string {
  const root = roots.find((r) => isWithinRoot(filePath, r));
  if (!root) return 'default';
  const relative = path.relative(root, path.dirname(filePath));
  if (!relative || relative.startsWith('..')) return 'default';
  const encoded = relative.split(path.sep)[0];
  return decodeClaudeProjectPath(encoded) ?? encoded;
}

function decodeClaudeProjectPath(encoded: string): string | null {
  const cached = projectPathCache.get(encoded);
  if (cached !== undefined) return cached;

  const resolved = resolveExistingHyphenEncodedAbsolutePath(encoded);
  projectPathCache.set(encoded, resolved);
  return resolved;
}

/**
 * Decode `-home-me-my-app` back to `/home/me/my-app`.
 *
 * WHY probe the disk: a `-` can be a path separator or part of a name, so the
 * only reliable decode is to try the longest existing directory at each step.
 */
function resolveExistingHyphenEncodedAbsolutePath(encoded: string): string | null {
  if (!encoded.startsWith('-')) return null;

  const parts = encoded.slice(1).split('-').filter(Boolean);
  if (parts.length === 0) return null;

  let current: string = path.sep;
  let index = 0;

  while (index < parts.length) {
    let matched: string | null = null;
    let matchedEnd = index;

    for (let end = parts.length; end > index; end--) {
      const candidate = parts.slice(index, end).join('-');
      const candidatePath = path.join(current, candidate);
      try {
        if (fs.statSync(candidatePath).isDirectory()) {
          matched = candidate;
          matchedEnd = end;
          break;
        }
      } catch {
        // Keep trying shorter segment groupings.
      }
    }

    if (!matched) return null;
    current = path.join(current, matched);
    index = matchedEnd;
  }

  return current;
}

/**
 * JSONL Session Directory Discovery
 *
 * WHAT: finds every directory under a root that holds `.jsonl` session files,
 * and rejects any result outside that root.
 *
 * WHY a separate module: providers use it, and it must not import the ingest
 * config. sync/sources.ts imports the config and the provider registry, so a
 * provider that imported sync/sources would create an import cycle.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import type { TraceSource } from '@/types/trace';
import { logger } from '../logger';
import type { DiscoveredSource } from './types';

/**
 * Validate that a candidate path is within an allowed root directory.
 * Uses resolved absolute paths to prevent traversal bypass via `..` segments.
 *
 * @param candidatePath - The path to validate
 * @param allowedRoot   - The allowed root directory
 * @returns true if candidatePath is within allowedRoot
 */
export function isWithinRoot(candidatePath: string, allowedRoot: string): boolean {
  const resolved = path.resolve(candidatePath);
  const root = path.resolve(allowedRoot);
  return resolved.startsWith(root + path.sep) || resolved === root;
}

/**
 * Discover all directories with `.jsonl` files under each root.
 *
 * WHY the root filter: a discovered path outside its root would let the
 * watcher and sync read files the user did not configure.
 *
 * @param type  - Provider id to stamp on each result
 * @param roots - Root directories to scan
 * @returns One entry per directory with sessions. A missing or unreadable
 *          root gives one entry with `error` set and sessionCount 0.
 */
export async function discoverJsonlSources(
  type: TraceSource,
  roots: string[]
): Promise<DiscoveredSource[]> {
  const allSources: DiscoveredSource[] = [];

  for (const root of roots) {
    const results = await discoverJsonlDirectories(type, root, 'Sessions directory not found');
    allSources.push(...results.filter((s) => {
      if (!s.path) return true;
      if (!isWithinRoot(s.path, root)) {
        logger.warn(`[sources] Rejected ${type} path outside root: ${s.path} (root: ${root})`);
        return false;
      }
      return true;
    }));
  }

  return allSources;
}

async function discoverJsonlDirectories(
  type: TraceSource,
  rootPath: string,
  missingMessage: string
): Promise<DiscoveredSource[]> {
  try {
    await fs.access(rootPath);
    const directories = await collectJsonlDirectories(rootPath);

    if (directories.length === 0) {
      return [{ type, path: rootPath, sessionCount: 0 }];
    }

    return directories.map((source) => ({
      type,
      path: source.path,
      sessionCount: source.sessionCount,
    }));
  } catch (err) {
    return [
      {
        type,
        path: rootPath,
        sessionCount: 0,
        error: err instanceof Error ? err.message : missingMessage,
      },
    ];
  }
}

async function collectJsonlDirectories(
  rootPath: string
): Promise<Array<{ path: string; sessionCount: number }>> {
  const entries = await fs.readdir(rootPath, { withFileTypes: true }) as Array<
    string | { name: string; isDirectory(): boolean; isFile(): boolean }
  >;
  let sessionCount = 0;
  const nestedSources: Array<{ path: string; sessionCount: number }> = [];

  for (const entry of entries) {
    const name = typeof entry === 'string' ? entry : entry.name;
    const entryPath = path.join(rootPath, name);
    const isDirectory =
      typeof entry === 'string' ? false : entry.isDirectory();
    const isFile = typeof entry === 'string' ? true : entry.isFile();

    if (isFile && name.endsWith('.jsonl')) {
      sessionCount += 1;
      continue;
    }

    if (isDirectory) {
      nestedSources.push(...await collectJsonlDirectories(entryPath));
    }
  }

  if (sessionCount > 0) {
    return [{ path: rootPath, sessionCount }, ...nestedSources];
  }

  return nestedSources;
}

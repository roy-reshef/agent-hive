/**
 * Source Discovery and Configuration
 *
 * Discovers the session directories of each provider under its configured
 * roots (CLAUDE_PROFILES or the default, resolved by tool-dirs.ts).
 *
 * WHY: sync calls discoverSources() with a provider id, so it needs no
 * provider-specific code.
 *
 * @module ingest/sync/sources
 */

import { TraceSource } from '@/types/trace';
import { getConfig } from '../config';
import { PROVIDERS } from '../providers';
import type { DiscoveredSource } from '../providers/types';

export { isWithinRoot } from '../providers/jsonl-discovery';
export type { DiscoveredSource } from '../providers/types';

// ============================================================================
// Discovery
// ============================================================================

/**
 * Discover the session directories of one provider under its configured roots.
 *
 * @param sourceType - Provider id
 * @returns The provider's discovered directories (errors are in each entry's `error`)
 */
export async function discoverSources(sourceType: TraceSource): Promise<DiscoveredSource[]> {
  const roots = getConfig().toolDirs.get(sourceType) ?? [];
  return PROVIDERS[sourceType].discover(roots);
}

'use client'

import { useAgentTool, useProfiles } from '@/lib/agent-tools/client-hooks'

/**
 * Hook: the configured profile names of the current tool, in config order.
 *
 * WHAT: the input of profileColorStyle (lib/profiles/profile-color.ts).
 * WHY the config order and not the picker's choice: a profile keeps its
 * color whatever the filter shows.
 * WHY apart from profile-color.ts: the Hive scene uses the colors without
 * React, so that module stays free of hooks.
 */
export function useProfileNames(): string[] {
  const { toolId } = useAgentTool()
  return useProfiles(toolId).profiles.map((p) => p.name)
}

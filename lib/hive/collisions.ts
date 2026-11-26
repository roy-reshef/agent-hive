/**
 * Collision warning: live agents that work in the same folder.
 *
 * WHAT: for each live agent, the other live agents with the same folder: its
 * session folder, or the pane folder of a claude with no transcript yet.
 * WHY: two agents in one folder can overwrite each other's files, and you see
 * it only later. Two worktrees of one repo are two folders, so their agents
 * get no warning.
 * WHY no branch rule: Claude Code stores "HEAD" as the branch of most
 * sessions, so one branch name does not mean one working tree.
 */

import { agentLabel } from '@/components/hive/hive-model'
import type { LiveAgent } from '@/types/hive'

/**
 * The other live agents in the folder of each agent.
 *
 * @param agents - The live agents of every profile
 * @returns Session id -> the other agents in its folder, in list order; an
 *          agent alone in its folder, or with no folder, has no entry
 */
export function sameFolderAgents(agents: readonly LiveAgent[]): Map<string, LiveAgent[]> {
  const byFolder = new Map<string, LiveAgent[]>()
  for (const agent of agents) {
    if (agent.project) byFolder.set(agent.project, [...(byFolder.get(agent.project) ?? []), agent])
  }
  const others = new Map<string, LiveAgent[]>()
  for (const group of byFolder.values()) {
    if (group.length < 2) continue
    for (const agent of group) others.set(agent.sessionId, group.filter((other) => other !== agent))
  }
  return others
}

/**
 * The warning in words, such as "same folder as ongoing, backlog".
 *
 * @param others - The other agents in the folder
 */
export function collisionText(others: readonly LiveAgent[]): string {
  return `same folder as ${others.map(agentLabel).join(', ')}`
}

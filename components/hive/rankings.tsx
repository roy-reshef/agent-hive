'use client'

import { useState } from 'react'
import { TimeWindowSelector, storedPeriod } from '@/components/ui/time-window-selector'
import { useTopModels, useTopProjects } from '@/lib/agent-tools/client-hooks'
import type { AgentToolId } from '@/lib/agent-tools/types'
import { TopModelsTable } from './top-models-table'
import { TopProjectsTable } from './top-projects-table'

/** localStorage key of the Models & projects tab's period. */
export const RANKINGS_PERIOD_STORAGE_KEY = 'agenthive:rankings-period'

/** The Models & projects tab's period; only this tab follows it. */
const useRankingsPeriod = storedPeriod(RANKINGS_PERIOD_STORAGE_KEY)

/**
 * Models & projects tab of the Hive panel: the tab's own period control,
 * then Top models and Top projects side by side, for that period and the profile.
 *
 * WHY here: they moved from the removed dashboard. They count the tokens used
 * in the period, so with the same period they add up to the Token usage totals.
 *
 * @param toolId - Current tool from AgentToolProvider
 */
export function Rankings({ toolId }: { toolId: AgentToolId }) {
  const [timeWindow, setTimeWindow] = useRankingsPeriod()
  const [modelSortBy, setModelSortBy] = useState('tokens')
  const [projectSortBy, setProjectSortBy] = useState('tokens')
  const { models, loading: modelsLoading, error: modelsError } = useTopModels(toolId, timeWindow, modelSortBy)
  const { projects, loading: projectsLoading, error: projectsError } = useTopProjects(toolId, timeWindow, projectSortBy)

  return (
    <>
      <div className="hive-panel-period">
        <TimeWindowSelector value={timeWindow} onChange={setTimeWindow} small />
      </div>
      <div className="hive-rankings">
        <TopModelsTable
          models={models}
          loading={modelsLoading}
          error={modelsError}
          sortBy={modelSortBy}
          onSortChange={setModelSortBy}
        />
        <TopProjectsTable
          projects={projects}
          loading={projectsLoading}
          error={projectsError}
          sortBy={projectSortBy}
          onSortChange={setProjectSortBy}
        />
      </div>
    </>
  )
}

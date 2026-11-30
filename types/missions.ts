/**
 * Missions API types (GET /api/v1/missions, BFF /missions).
 *
 * WHAT: a mission is the root sessions with the same name you gave (/rename)
 * in one profile. Its facts come from the newest of those sessions. A live
 * session you did not name is a mission of its own (unnamed).
 * WHY: the Missions page shows where each mission stands, so you can catch
 * up without opening every session.
 */

import type { JobKind } from './hive'

/** A text from the transcript and when it was written. */
export interface MissionText {
  text: string
  at: string | null
}

/** A file the session changed, and the time of its last change. */
export interface MissionEdit {
  /** Relative to the session folder when in it, ~/... when in the home folder, else absolute */
  path: string
  at: string
}

/**
 * One stretch of agent work on the timeline: from the prompt (or the job
 * notice) that started it to the last message before the agent stopped.
 */
export interface MissionTurn {
  start: string
  end: string
  /** True when your prompt started it; false for a cron, a /loop wake-up or a job notice */
  byYou: boolean
  /** The prompt, cut; '' for a job notice */
  text: string
}

/** One background job on the timeline. */
export interface MissionJob {
  /** The tool call id: the key of the job in the live feed while it runs */
  key: string
  kind: Exclude<JobKind, 'cron' | 'loop'>
  /** Its description or command */
  label: string
  start: string
  /** Its end notice, its TaskStop or its timeout; null when none is known (it runs, or it died with its session) */
  end: string | null
}

/** The work of a mission's sessions in the last MISSION_TIMELINE_MS, oldest first. */
export interface MissionTimeline {
  turns: MissionTurn[]
  jobs: MissionJob[]
}

export interface Mission {
  /** The name you gave; Claude's title, or '', for an unnamed session */
  name: string
  /** A live session you did not name with /rename: the page shows it while it runs in a pane or needs you */
  unnamed?: true
  /** When you pinned it; absent when it is not pinned */
  pinnedAt?: string
  /** Listed only because it is pinned: no activity in the window and no pane. The page shows it on the shelf only */
  pinnedOnly?: true
  /** Profile of the session files; '' when no profile root holds them */
  profile: string
  /** The newest session of the mission */
  sessionId: string
  project: string
  branch: string | null
  /** How many sessions in the window have this name */
  sessions: number
  /** Last activity of the newest session */
  updatedAt: string | null
  /** Claude's latest recap of the newest session ("You want X. Your next step: Y.") */
  recap: MissionText | null
  /** Your last prompt */
  lastAsk: MissionText | null
  /** The agent's last text reply */
  lastAnswer: MissionText | null
  /** When each of your prompts started, newest first (at most MISSION_TURN_LIMIT) */
  turnTimes: string[]
  /** The files it changed, newest change first (at most MISSION_EDIT_LIMIT) */
  edits: MissionEdit[]
  /** The work of all its sessions in the last MISSION_TIMELINE_MS, for the Gantt */
  timeline: MissionTimeline
}

/** The answer to PUT and DELETE .../sessions/:id/pin. */
export interface PinState {
  pinned: boolean
}

export interface MissionsResponse {
  missions: Mission[]
  generatedAt: string
}

/**
 * Missions API types (GET /api/v1/missions, BFF /missions).
 *
 * WHAT: a mission is the root sessions with the same name you gave (/rename)
 * in one profile. Its facts come from the newest of those sessions.
 * WHY: the Missions page shows where each mission stands, so you can catch
 * up without opening every session.
 */

/** A text from the transcript and when it was written. */
export interface MissionText {
  text: string
  at: string | null
}

/** A file the session changed, and the time of its last change. */
export interface MissionEdit {
  path: string
  at: string
}

export interface Mission {
  /** The name you gave */
  name: string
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
}

export interface MissionsResponse {
  missions: Mission[]
  generatedAt: string
}

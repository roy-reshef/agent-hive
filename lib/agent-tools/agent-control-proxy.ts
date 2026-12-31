/**
 * BFF for agent control: can the dashboard start a claude, start one, ask
 * how a new one is, start, list and close plain shells, list and create
 * folders for its dialog, end or delete a session, cancel a job of a session, answer the dialog of a
 * session, continue a session that has no claude in tmux, and start a work
 * item of the software factory, approve its plan, and approve or reject the
 * rules that its lessons propose.
 *
 * WHAT: checks a browser request, adds the control token, and passes the
 * ingest answer through with its status and error text.
 * WHY the status passes on (unlike other routes, where sanitizeError turns a
 * refusal into 502): the dialog shows ingest's reason, for example "No such
 * directory".
 *
 * The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { assertSourceToolId } from '@/lib/agent-tools/registry'
import {
  IngestHttpError,
  SessionValidationError,
  fetchIngest,
  requestIngest,
  requireSourceScopedSession,
  sanitizeError,
  validateSessionId,
} from '@/lib/agent-tools/server-adapter'
import type { SourceToolId } from '@/lib/agent-tools/types'
import type { TraceSession } from '@/types/trace'
import { FACTORY_ITEM_ID_REGEX, type DecideRuleRequest, type StartFactoryItemRequest } from '@/types/automation'
import { controlHeaders, isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import { jsonError } from '@/lib/agent-tools/bff-route'
import {
  AGENT_NAME_REGEX,
  DIALOG_KEY_REGEX,
  DIALOG_SIGNATURE_REGEX,
  JOB_KEY_REGEX,
  SHELL_NAME_REGEX,
  isAnswerText,
  type AnswerDialogRequest,
  type CancelJobRequest,
  type ContinueRequest,
  type CreateDirRequest,
  type NewAgentRequest,
  type TerminalAvailability,
} from '@/types/terminal'

/** Starting claude waits for tmux (3 s); ending it waits up to 5 s for /exit. More is a hang. */
const INGEST_TIMEOUT_MS = 12_000

/** A 400 or 403 response when the request may not use terminal control; null when it may. */
function refuse(request: NextRequest, tool: string): Response | null {
  try {
    assertSourceToolId(tool)
  } catch {
    return jsonError('Invalid request', 400)
  }
  return isTrustedControlRequest(request.headers, request.method) ? null : jsonError('Forbidden', 403)
}

/**
 * Send one request to ingest and pass its JSON answer through.
 *
 * @param ingestPath - The ingest path
 * @param method     - GET or POST
 * @param body       - The JSON body of a POST
 */
async function passJson(ingestPath: string, method: 'GET' | 'POST', body?: unknown): Promise<Response> {
  try {
    const { status, data } = await requestIngest<unknown>(ingestPath, {
      method,
      body,
      cache: 'no-store',
      timeout: INGEST_TIMEOUT_MS,
      headers: controlHeaders(),
    })
    return Response.json(data, { status })
  } catch (err) {
    if (err instanceof IngestHttpError) return jsonError(err.upstreamError ?? 'Request failed', err.status)
    return jsonError('Ingest service unreachable', 502)
  }
}

/**
 * GET: whether the dashboard can start a claude ({ available }).
 * WHY the BFF answers alone: terminal control is on when the dashboard got the
 * control token; ingest gets the same token from the same launcher.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 */
export function newAgentsAvailable(request: NextRequest, tool: string): Response {
  return refuse(request, tool) ?? Response.json({ available: Object.keys(controlHeaders()).length > 0 })
}

/**
 * POST: start a new claude (NewAgentRequest); passes on only the known fields.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 */
export async function startNewAgent(request: NextRequest, tool: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<NewAgentRequest> | null
  if (!body || typeof body !== 'object') return jsonError('Invalid request', 400)
  const { profile, cwd, cols, rows, prompt, model } = body
  return passJson('/api/v1/agents', 'POST', { profile, cwd, cols, rows, prompt, model })
}

/**
 * POST: start a plain shell from the "+" dialog (NewAgentRequest ->
 * NewAgentResponse); passes on only the known fields.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 */
export async function startNewShell(request: NextRequest, tool: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<NewAgentRequest> | null
  if (!body || typeof body !== 'object') return jsonError('Invalid request', 400)
  const { profile, cwd, cols, rows } = body
  return passJson('/api/v1/shells', 'POST', { profile, cwd, cols, rows })
}

/**
 * GET: the shells from the "+" dialog that run (ShellList), for the left bar.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 */
export async function listShells(request: NextRequest, tool: string): Promise<Response> {
  return refuse(request, tool) ?? passJson('/api/v1/shells', 'GET')
}

/**
 * POST: close a shell from the "+" dialog (CloseShellResponse).
 * WHY the name check here too: a claude or a session shell name never reaches ingest.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 * @param name    - tmux session name from the URL (term-<folder>-<hex>)
 */
export async function closeShell(request: NextRequest, tool: string, name: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  if (!SHELL_NAME_REGEX.test(name)) return jsonError('Invalid request', 400)
  return passJson(`/api/v1/shells/${encodeURIComponent(name)}/close`, 'POST', {})
}

/**
 * GET: how a new claude is (NewAgentStatus).
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 * @param name    - tmux session name from the URL
 */
export async function newAgentStatus(request: NextRequest, tool: string, name: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  if (!AGENT_NAME_REGEX.test(name)) return jsonError('Invalid request', 400)
  return passJson(`/api/v1/agents/${encodeURIComponent(name)}`, 'GET')
}

/**
 * GET: the subfolders of a folder (DirListing), for the New agent dialog.
 *
 * @param request - The browser request; `path` is the folder (a leading ~ is allowed)
 * @param tool    - Provider id from the URL
 */
export async function listAgentDirs(request: NextRequest, tool: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const folder = request.nextUrl.searchParams.get('path') ?? ''
  return passJson(`/api/v1/dirs?${new URLSearchParams({ path: folder })}`, 'GET')
}

/**
 * POST: create one folder (CreateDirRequest -> CreateDirResponse), for the
 * New agent dialog; passes on only the known fields.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 */
export async function createAgentDir(request: NextRequest, tool: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<CreateDirRequest> | null
  if (!body || typeof body !== 'object') return jsonError('Invalid request', 400)
  const { path, name } = body
  return passJson('/api/v1/dirs', 'POST', { path, name })
}

/**
 * Require a session of this tool, or a claude before its first prompt.
 *
 * WHAT: a session in the DB must belong to this tool. A session id that the
 * DB does not know passes only when a pane in agenthive tmux carries it.
 * WHY: the New agent page shows End from the start, and claude writes no
 * transcript, so the DB has no row, before the first prompt. Ingest's End
 * acts only on the pane that carries the id.
 *
 * @param sessionId - Session id from the URL
 * @param tool      - Provider id from the URL
 */
async function requireSessionOrPane(sessionId: string, tool: SourceToolId): Promise<void> {
  const path = `/api/v1/sessions/${encodeURIComponent(sessionId)}`
  try {
    const session = await fetchIngest<TraceSession>(path, { cache: 'no-store' })
    if (session.source === tool) return
    throw new SessionValidationError('Session not found', 404)
  } catch (err) {
    // Ingest answers 404 only when the session is not in the DB.
    if (!(err instanceof IngestHttpError && err.status === 404)) throw err
  }
  const pane = await fetchIngest<TerminalAvailability>(`${path}/terminal`, { cache: 'no-store', headers: controlHeaders() })
  if (!pane.available) throw new SessionValidationError('Session not found', 404)
}

/**
 * POST: end the claude of a session and its shell (EndSessionResponse).
 * Checks first that the session belongs to this tool, or that it is a claude
 * before its first prompt (see requireSessionOrPane).
 *
 * @param request   - The browser request
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
export async function endSession(request: NextRequest, tool: string, sessionId: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  try {
    validateSessionId(sessionId)
    await requireSessionOrPane(sessionId, assertSourceToolId(tool))
  } catch (err) {
    const { error, code } = sanitizeError(err)
    return jsonError(error, code)
  }
  return passJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/end`, 'POST', {})
}

/**
 * POST: delete a session from the whole system (DeleteSessionResponse).
 * Ingest ends its claude in agenthive tmux first, then deletes its files in
 * the profile and its rows. Checks first that the session belongs to this tool.
 *
 * @param request   - The browser request
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
export async function deleteSession(request: NextRequest, tool: string, sessionId: string): Promise<Response> {
  const refused = refuse(request, tool) ?? await refuseSession(tool, sessionId)
  if (refused) return refused
  return passJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/delete`, 'POST', {})
}

/**
 * POST: ask the claude of a session to stop one job (CancelJobRequest ->
 * CancelJobResponse). Checks first that the session belongs to this tool.
 * WHY only the key goes on: ingest builds the typed text from the job in its
 * DB, so the browser cannot choose what is typed.
 *
 * @param request   - The browser request
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
export async function cancelJob(request: NextRequest, tool: string, sessionId: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<CancelJobRequest> | null
  if (typeof body?.key !== 'string' || !JOB_KEY_REGEX.test(body.key)) return jsonError('Invalid request', 400)
  try {
    validateSessionId(sessionId)
    await requireSourceScopedSession(sessionId, assertSourceToolId(tool))
  } catch (err) {
    const { error, code } = sanitizeError(err)
    return jsonError(error, code)
  }
  return passJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/jobs/cancel`, 'POST', { key: body.key })
}

/**
 * POST: answer the permission prompt or question on the session's pane
 * (AnswerDialogRequest). Ingest types only while the pane still shows the
 * dialog with this signature, and passes its reason on when it did not.
 *
 * WHY the body is built again: only the three known fields go to ingest.
 *
 * @param request   - The browser request
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
export async function answerDialog(request: NextRequest, tool: string, sessionId: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<Record<keyof AnswerDialogRequest, unknown>> | null
  const { signature, key, text } = body ?? {}
  if (typeof signature !== 'string' || !DIALOG_SIGNATURE_REGEX.test(signature)) return jsonError('Invalid request', 400)
  if (typeof key !== 'string' || !DIALOG_KEY_REGEX.test(key)) return jsonError('Invalid request', 400)
  if (text !== undefined && !isAnswerText(text)) return jsonError('Your text must be one line of up to 2000 characters', 400)
  const denied = await refuseSession(tool, sessionId)
  if (denied) return denied
  const answer: AnswerDialogRequest = { signature, key, ...(text !== undefined ? { text } : {}) }
  return passJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/answer`, 'POST', answer)
}

/**
 * The error response when the session id is bad or the session is not of this tool; null when it is.
 *
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
async function refuseSession(tool: string, sessionId: string): Promise<Response | null> {
  try {
    validateSessionId(sessionId)
    await requireSourceScopedSession(sessionId, assertSourceToolId(tool))
    return null
  } catch (err) {
    const { error, code } = sanitizeError(err)
    return jsonError(error, code)
  }
}

/**
 * GET: how the dashboard can continue a session that has no claude in tmux
 * (ContinueOptions). Checks first that the session belongs to this tool.
 *
 * @param request   - The browser request
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
export async function continueOptions(request: NextRequest, tool: string, sessionId: string): Promise<Response> {
  const refused = refuse(request, tool) ?? await refuseSession(tool, sessionId)
  if (refused) return refused
  return passJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/continue`, 'GET')
}

/**
 * POST: resume the session, or start a new claude in its folder
 * (ContinueRequest -> NewAgentResponse). Checks first that the session belongs
 * to this tool.
 * WHY only the mode and the size go on: ingest takes the folder and the
 * profile from the session, so the browser cannot choose them.
 *
 * @param request   - The browser request
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 */
export async function continueSession(request: NextRequest, tool: string, sessionId: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<ContinueRequest> | null
  if (body?.mode !== 'resume' && body?.mode !== 'new') return jsonError('Invalid request', 400)
  const sessionRefused = await refuseSession(tool, sessionId)
  if (sessionRefused) return sessionRefused
  const { mode, cols, rows } = body
  return passJson(`/api/v1/sessions/${encodeURIComponent(sessionId)}/continue`, 'POST', { mode, cols, rows })
}

/**
 * POST: start a work item of the software factory (StartFactoryItemRequest ->
 * { name, id }); passes on only the known fields.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 */
export async function startFactoryItem(request: NextRequest, tool: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  const body = await request.json().catch(() => null) as Partial<StartFactoryItemRequest> | null
  if (!body || typeof body !== 'object') return jsonError('Invalid request', 400)
  const { profile, title, key, link, details, cols, rows } = body
  return passJson('/api/v1/factory/items', 'POST', { profile, title, key, link, details, cols, rows })
}

/**
 * POST: approve the plan of a work item, so its coder can start
 * (ApprovePlanResponse).
 * WHY the id check here too: only an item id reaches the ingest path.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 * @param id      - The item id from the URL
 */
export async function approveFactoryPlan(request: NextRequest, tool: string, id: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  if (!FACTORY_ITEM_ID_REGEX.test(id)) return jsonError('Invalid request', 400)
  return passJson(`/api/v1/factory/items/${encodeURIComponent(id)}/approve-plan`, 'POST', {})
}

/**
 * POST: approve or reject a rule that the lessons of a work item propose
 * (DecideRuleRequest -> DecideRuleResponse). An approved rule goes into the
 * prompts of later items.
 * WHY the checks here too: only an item id and a rule number reach the
 * ingest path, and only the decision reaches ingest.
 *
 * @param request - The browser request
 * @param tool    - Provider id from the URL
 * @param id      - The item id from the URL
 * @param ruleId  - The rule id from the URL
 */
export async function decideFactoryRule(request: NextRequest, tool: string, id: string, ruleId: string): Promise<Response> {
  const refused = refuse(request, tool)
  if (refused) return refused
  if (!FACTORY_ITEM_ID_REGEX.test(id) || !/^\d{1,9}$/.test(ruleId)) return jsonError('Invalid request', 400)
  const body = await request.json().catch(() => null) as Partial<DecideRuleRequest> | null
  if (body?.decision !== 'approve' && body?.decision !== 'reject') return jsonError('Invalid request', 400)
  return passJson(`/api/v1/factory/items/${encodeURIComponent(id)}/rules/${ruleId}`, 'POST', { decision: body.decision })
}

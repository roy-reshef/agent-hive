/**
 * BFF SSE pass-through for the terminal streams.
 *
 * WHAT: checks a browser request for a terminal stream (the agent's tmux
 * pane, the session's shell, or a new claude or shell by its tmux session name), adds
 * the control token and passes the ingest SSE stream through. When ingest refuses, its status and error text
 * pass through, so the EventSource stops instead of reconnecting.
 *
 * WHY one function for both streams: they type into the user's machine, so
 * both must run the same checks. Two copies could drift apart.
 *
 * The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { assertSourceToolId } from '@/lib/agent-tools/registry'
import { validateSessionId } from '@/lib/agent-tools/server-adapter'
import { jsonError, sseResponse } from '@/lib/agent-tools/bff-route'
import { getIngestBaseUrl } from '@/lib/ingest-url'
import { controlHeaders, isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import { AGENT_NAME_REGEX, SHELL_NAME_REGEX } from '@/types/terminal'

/** Which stream: the claude pane (`terminal`) or the session's shell (`shell`). */
export type TerminalStreamKind = 'terminal' | 'shell'

/**
 * Pass one terminal stream of a session from ingest to the browser.
 *
 * @param request   - The browser request (forwards `cols` and `rows`)
 * @param tool      - Provider id from the URL
 * @param sessionId - Session id from the URL
 * @param kind      - Which stream
 */
export async function proxyTerminalStream(
  request: NextRequest,
  tool: string,
  sessionId: string,
  kind: TerminalStreamKind,
): Promise<Response> {
  try {
    assertSourceToolId(tool)
    validateSessionId(sessionId)
  } catch {
    return jsonError('Invalid request', 400)
  }
  return passStream(request, `/api/v1/sessions/${encodeURIComponent(sessionId)}/${kind}/stream`)
}

/**
 * Pass the terminal stream of a new claude, by its tmux session name.
 *
 * @param request - The browser request (forwards `cols` and `rows`)
 * @param tool    - Provider id from the URL
 * @param name    - tmux session name from the URL (claude-<folder>-<hex>)
 */
export async function proxyAgentStream(request: NextRequest, tool: string, name: string): Promise<Response> {
  try {
    assertSourceToolId(tool)
  } catch {
    return jsonError('Invalid request', 400)
  }
  if (!AGENT_NAME_REGEX.test(name)) return jsonError('Invalid request', 400)
  return passStream(request, `/api/v1/agents/${encodeURIComponent(name)}/stream`)
}

/**
 * Pass the terminal stream of a shell from the "+" dialog, by its tmux session name.
 *
 * @param request - The browser request (forwards `cols` and `rows`)
 * @param tool    - Provider id from the URL
 * @param name    - tmux session name from the URL (term-<folder>-<hex>)
 */
export async function proxyNewShellStream(request: NextRequest, tool: string, name: string): Promise<Response> {
  try {
    assertSourceToolId(tool)
  } catch {
    return jsonError('Invalid request', 400)
  }
  if (!SHELL_NAME_REGEX.test(name)) return jsonError('Invalid request', 400)
  return passStream(request, `/api/v1/shells/${encodeURIComponent(name)}/stream`)
}

/**
 * Check the request and pass one ingest SSE stream through.
 *
 * @param request    - The browser request (forwards `cols` and `rows`)
 * @param ingestPath - The ingest stream path, without a query
 */
async function passStream(request: NextRequest, ingestPath: string): Promise<Response> {
  if (!isTrustedControlRequest(request.headers, request.method)) return jsonError('Forbidden', 403)

  const qs = new URLSearchParams()
  for (const key of ['cols', 'rows']) {
    const value = request.nextUrl.searchParams.get(key)
    if (value) qs.set(key, value)
  }

  try {
    const ingestRes = await fetch(
      `${getIngestBaseUrl()}${ingestPath}?${qs}`,
      {
        headers: { Accept: 'text/event-stream', ...controlHeaders() },
        cache: 'no-store',
        // Client disconnect closes the ingest stream, which closes the tmux client.
        signal: request.signal,
      },
    )
    if (!ingestRes.ok || !ingestRes.body) {
      const body = await ingestRes.json().catch(() => ({})) as { error?: unknown }
      return jsonError(typeof body.error === 'string' ? body.error : 'Terminal unavailable', ingestRes.status || 502)
    }
    return sseResponse(ingestRes.body)
  } catch {
    return jsonError('Ingest service unreachable', 502)
  }
}

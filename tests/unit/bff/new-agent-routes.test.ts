/**
 * Tests for the BFF agent control routes: new agents, new shells and ending a session.
 *
 * WHY: these routes start claude on the user's machine and show its
 * terminal. They must refuse a request from another page, add the control
 * token, pass on only the known fields, and pass ingest's reason on with its
 * status, so the dialog can show it. fetch is stubbed: a fake ingest.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET as getAvailable, POST as postAgent } from '@/app/api/agent-tools/[tool]/agents/route'
import { GET as getStatus } from '@/app/api/agent-tools/[tool]/agents/[name]/route'
import { GET as getStream } from '@/app/api/agent-tools/[tool]/agents/[name]/stream/route'
import { GET as getShells, POST as postShell } from '@/app/api/agent-tools/[tool]/shells/route'
import { GET as getShellStream } from '@/app/api/agent-tools/[tool]/shells/[name]/stream/route'
import { POST as postShellClose } from '@/app/api/agent-tools/[tool]/shells/[name]/close/route'
import { POST as postEnd } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/end/route'
import { POST as postCancel } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/jobs/cancel/route'
import { POST as postAnswer } from '@/app/api/agent-tools/[tool]/sessions/[sessionId]/answer/route'
import { GET as getDirs } from '@/app/api/agent-tools/[tool]/dirs/route'
import { CONTROL_TOKEN_HEADER } from '@/types/terminal'

const TOKEN = '0123456789abcdef0123456789abcdef'
const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }
const BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/agents'
const toolParams = { params: Promise.resolve({ tool: 'claude-code' }) }
const nameParams = (name: string) => ({ params: Promise.resolve({ tool: 'claude-code', name }) })

/** A fake ingest that answers each request with `status` and `body`. */
function stubIngest(status: number, body: unknown) {
  const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
    status === 200 && typeof body === 'string'
      ? new Response(body, { status, headers: { 'Content-Type': 'text/event-stream' } })
      : Response.json(body, { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

beforeEach(() => {
  vi.stubEnv('AGENTHIVE_CONTROL_TOKEN', TOKEN)
  vi.stubEnv('INGEST_URL', 'http://127.0.0.1:8078')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('new agent routes', () => {
  it('says whether the dashboard can start a claude', async () => {
    const own = new NextRequest(BASE, { headers: OWN_PAGE })
    expect(await (await getAvailable(own, toolParams)).json()).toEqual({ available: true })
    vi.stubEnv('AGENTHIVE_CONTROL_TOKEN', '')
    expect(await (await getAvailable(own, toolParams)).json()).toEqual({ available: false })
  })

  it('starts a claude with the token and only the known fields', async () => {
    const fetchSpy = stubIngest(201, { name: 'claude-app-ab12' })
    const res = await postAgent(new NextRequest(BASE, {
      method: 'POST',
      headers: OWN_PAGE,
      body: JSON.stringify({ profile: 'personal', cwd: '~/app', cols: 100, rows: 30, command: 'rm -rf /' }),
    }), toolParams)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ name: 'claude-app-ab12' })
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/agents')
    expect((init?.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
    expect(JSON.parse(String(init?.body))).toEqual({ profile: 'personal', cwd: '~/app', cols: 100, rows: 30 })
  })

  it("passes ingest's reason on with its status", async () => {
    stubIngest(400, { error: 'No such directory: /nope' })
    const res = await postAgent(new NextRequest(BASE, {
      method: 'POST', headers: OWN_PAGE, body: JSON.stringify({ profile: 'personal', cwd: '/nope' }),
    }), toolParams)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'No such directory: /nope' })
  })

  it('refuses another site, and a POST without Origin, without calling ingest', async () => {
    const fetchSpy = stubIngest(201, { name: 'x' })
    const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' }
    const body = JSON.stringify({ profile: 'personal', cwd: '/w' })
    expect((await postAgent(new NextRequest(BASE, { method: 'POST', headers: cross, body }), toolParams)).status).toBe(403)
    expect((await postAgent(new NextRequest(BASE, { method: 'POST', headers: { host: '127.0.0.1:3030' }, body }), toolParams)).status).toBe(403)
    expect((await getStatus(new NextRequest(`${BASE}/claude-app-ab12`, { headers: cross }), nameParams('claude-app-ab12'))).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('lists folders with the token, refuses another site, and passes the reason on', async () => {
    const listing = { dir: '/h/dev', parent: '/h', home: '/h', dirs: ['app'], truncated: false }
    const fetchSpy = stubIngest(200, listing)
    const dirsUrl = 'http://127.0.0.1:3030/api/agent-tools/claude-code/dirs?path=~%2Fdev%20x'
    const res = await getDirs(new NextRequest(dirsUrl, { headers: OWN_PAGE }), toolParams)
    expect(await res.json()).toEqual(listing)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/dirs?path=%7E%2Fdev+x')
    expect((init?.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)

    const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' }
    expect((await getDirs(new NextRequest(dirsUrl, { headers: cross }), toolParams)).status).toBe(403)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    stubIngest(404, { error: 'No such directory: /nope' })
    const gone = await getDirs(new NextRequest('http://127.0.0.1:3030/api/agent-tools/claude-code/dirs?path=/nope', { headers: OWN_PAGE }), toolParams)
    expect(gone.status).toBe(404)
    expect(await gone.json()).toEqual({ error: 'No such directory: /nope' })
  })

  it('asks for the status and the stream of a claude tmux session only', async () => {
    const fetchSpy = stubIngest(200, { running: true, sessionId: null, ready: false })
    const status = await getStatus(new NextRequest(`${BASE}/claude-app-ab12`, { headers: OWN_PAGE }), nameParams('claude-app-ab12'))
    expect(await status.json()).toEqual({ running: true, sessionId: null, ready: false })
    expect(fetchSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/agents/claude-app-ab12')
    const shell = await getStatus(new NextRequest(`${BASE}/shell-s-1`, { headers: OWN_PAGE }), nameParams('shell-s-1'))
    expect(shell.status).toBe(400)

    const streamSpy = stubIngest(200, 'event: ready\ndata: {}\n\n')
    const stream = await getStream(new NextRequest(`${BASE}/claude-app-ab12/stream?cols=100&rows=30`, { headers: OWN_PAGE }), nameParams('claude-app-ab12'))
    expect(stream.headers.get('content-type')).toBe('text/event-stream')
    expect(streamSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/agents/claude-app-ab12/stream?cols=100&rows=30')
  })
})

describe('new shell routes', () => {
  const SHELLS = 'http://127.0.0.1:3030/api/agent-tools/claude-code/shells'
  const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' }

  it('starts a shell with the token and only the known fields', async () => {
    const fetchSpy = stubIngest(201, { name: 'term-app-ab12' })
    const res = await postShell(new NextRequest(SHELLS, {
      method: 'POST',
      headers: OWN_PAGE,
      body: JSON.stringify({ profile: 'personal', cwd: '~/app', cols: 100, rows: 30, command: 'rm -rf /' }),
    }), toolParams)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ name: 'term-app-ab12' })
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/shells')
    expect((init?.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
    expect(JSON.parse(String(init?.body))).toEqual({ profile: 'personal', cwd: '~/app', cols: 100, rows: 30 })
  })

  it('lists the shells with the token, and passes the reason on', async () => {
    const list = { shells: [{ name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app' }] }
    const fetchSpy = stubIngest(200, list)
    expect(await (await getShells(new NextRequest(SHELLS, { headers: OWN_PAGE }), toolParams)).json()).toEqual(list)
    expect((fetchSpy.mock.calls[0][1]?.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
    stubIngest(403, { error: 'Terminal control is off' })
    expect((await getShells(new NextRequest(SHELLS, { headers: OWN_PAGE }), toolParams)).status).toBe(403)
  })

  it('refuses another site without calling ingest', async () => {
    const fetchSpy = stubIngest(201, { name: 'x' })
    const body = JSON.stringify({ profile: 'personal', cwd: '/w' })
    expect((await postShell(new NextRequest(SHELLS, { method: 'POST', headers: cross, body }), toolParams)).status).toBe(403)
    expect((await getShells(new NextRequest(SHELLS, { headers: cross }), toolParams)).status).toBe(403)
    const stream = new NextRequest(`${SHELLS}/term-app-ab12/stream`, { headers: cross })
    expect((await getShellStream(stream, nameParams('term-app-ab12'))).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('closes a shell with the token, and never sends a claude or session shell name to ingest', async () => {
    const fetchSpy = stubIngest(200, { closed: true })
    const res = await postShellClose(
      new NextRequest(`${SHELLS}/term-app-ab12/close`, { method: 'POST', headers: OWN_PAGE }),
      nameParams('term-app-ab12'),
    )
    expect(await res.json()).toEqual({ closed: true })
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/shells/term-app-ab12/close')
    expect((init?.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
    for (const name of ['claude-app-ab12', 'shell-s-1']) {
      const bad = await postShellClose(new NextRequest(`${SHELLS}/${name}/close`, { method: 'POST', headers: OWN_PAGE }), nameParams(name))
      expect(bad.status).toBe(400)
    }
    const cross = await postShellClose(
      new NextRequest(`${SHELLS}/term-app-ab12/close`, { method: 'POST', headers: { host: '127.0.0.1:3030', origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' } }),
      nameParams('term-app-ab12'),
    )
    expect(cross.status).toBe(403)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('streams a shell from the "+" dialog only, not a claude or a session shell', async () => {
    const streamSpy = stubIngest(200, 'event: ready\ndata: {}\n\n')
    const stream = await getShellStream(
      new NextRequest(`${SHELLS}/term-app-ab12/stream?cols=100&rows=30`, { headers: OWN_PAGE }),
      nameParams('term-app-ab12'),
    )
    expect(stream.headers.get('content-type')).toBe('text/event-stream')
    expect(streamSpy.mock.calls[0][0]).toBe('http://127.0.0.1:8078/api/v1/shells/term-app-ab12/stream?cols=100&rows=30')
    for (const name of ['claude-app-ab12', 'shell-s-1']) {
      const res = await getShellStream(new NextRequest(`${SHELLS}/${name}/stream`, { headers: OWN_PAGE }), nameParams(name))
      expect(res.status).toBe(400)
    }
    expect(streamSpy).toHaveBeenCalledTimes(1)
  })
})

describe('end session route', () => {
  const END_URL = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/end'
  const endParams = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }

  /** A fake ingest: the session lookup answers with `source`; the end answers with `end`. */
  function stubEndIngest(source: string, end: { status: number; body: unknown }) {
    const fetchSpy = vi.fn(async (url: string) =>
      url.endsWith('/end') ? Response.json(end.body, { status: end.status }) : Response.json({ id: 's-1', source }))
    vi.stubGlobal('fetch', fetchSpy)
    return fetchSpy
  }

  it('ends a session of this tool with the token, and passes the answer on', async () => {
    const fetchSpy = stubEndIngest('claude-code', { status: 200, body: { ended: true, forced: false } })
    const res = await postEnd(new NextRequest(END_URL, { method: 'POST', headers: OWN_PAGE }), endParams)
    expect(await res.json()).toEqual({ ended: true, forced: false })
    const [url, init] = fetchSpy.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/sessions/s-1/end')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
  })

  it('refuses another site, a session of another tool, and passes a 404 on', async () => {
    const fetchSpy = stubEndIngest('other', { status: 200, body: {} })
    const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example' }
    expect((await postEnd(new NextRequest(END_URL, { method: 'POST', headers: cross }), endParams)).status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect((await postEnd(new NextRequest(END_URL, { method: 'POST', headers: OWN_PAGE }), endParams)).status).toBe(404)

    stubEndIngest('claude-code', { status: 404, body: { error: 'Session does not run in agenthive tmux' } })
    const notInTmux = await postEnd(new NextRequest(END_URL, { method: 'POST', headers: OWN_PAGE }), endParams)
    expect(notInTmux.status).toBe(404)
    expect(await notInTmux.json()).toEqual({ error: 'Session does not run in agenthive tmux' })
  })
})

describe('end session route before the first prompt', () => {
  const END_URL = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/end'
  const endParams = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }
  const post = () => postEnd(new NextRequest(END_URL, { method: 'POST', headers: OWN_PAGE }), endParams)

  /** A fake ingest: no session row; the pane check answers with `pane`; the end answers ended. */
  function stubNoRow(pane: unknown) {
    const fetchSpy = vi.fn(async (url: string) =>
      url.endsWith('/end') ? Response.json({ ended: true, forced: false })
        : url.endsWith('/terminal') ? Response.json(pane)
          : Response.json({ error: 'Session not found' }, { status: 404 }))
    vi.stubGlobal('fetch', fetchSpy)
    return fetchSpy
  }

  it('ends a claude that has no session row yet when a pane carries its id', async () => {
    const fetchSpy = stubNoRow({ available: true })
    expect(await (await post()).json()).toEqual({ ended: true, forced: false })
    const [url, init] = fetchSpy.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/sessions/s-1/terminal')
    expect((init.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
  })

  it('refuses an id that neither the DB nor a pane knows, and ends nothing', async () => {
    const fetchSpy = stubNoRow({ available: false, reason: 'not_in_tmux' })
    expect((await post()).status).toBe(404)
    expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/end'))).toBe(false)
  })
})

describe('cancel job route', () => {
  const CANCEL_URL = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/jobs/cancel'
  const cancelParams = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }
  const post = (body: unknown, headers: Record<string, string> = OWN_PAGE) =>
    postCancel(new NextRequest(CANCEL_URL, { method: 'POST', headers, body: JSON.stringify(body) }), cancelParams)

  /** A fake ingest: the session lookup answers with `source`; the cancel answers with `cancel`. */
  function stubCancelIngest(source: string, cancel: { status: number; body: unknown }) {
    const fetchSpy = vi.fn(async (url: string) =>
      url.endsWith('/jobs/cancel') ? Response.json(cancel.body, { status: cancel.status }) : Response.json({ id: 's-1', source }))
    vi.stubGlobal('fetch', fetchSpy)
    return fetchSpy
  }

  it('passes only the job key on, with the token', async () => {
    const fetchSpy = stubCancelIngest('claude-code', { status: 200, body: { sent: true } })
    const res = await post({ key: 'toolu_1', text: 'rm -rf /' })
    expect(await res.json()).toEqual({ sent: true })
    const [url, init] = fetchSpy.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/sessions/s-1/jobs/cancel')
    expect(JSON.parse(String(init.body))).toEqual({ key: 'toolu_1' })
    expect((init.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
  })

  it("refuses another site and a bad key without calling ingest, and passes ingest's reason on", async () => {
    const fetchSpy = stubCancelIngest('claude-code', { status: 409, body: { error: 'This job does not run any more' } })
    expect((await post({ key: 'toolu_1' }, { host: '127.0.0.1:3030', origin: 'http://evil.example' })).status).toBe(403)
    expect((await post({ key: 'a b' })).status).toBe(400)
    expect(fetchSpy).not.toHaveBeenCalled()
    const gone = await post({ key: 'toolu_1' })
    expect(gone.status).toBe(409)
    expect(await gone.json()).toEqual({ error: 'This job does not run any more' })
  })
})

describe('answer dialog route', () => {
  const ANSWER_URL = 'http://127.0.0.1:3030/api/agent-tools/claude-code/sessions/s-1/answer'
  const answerParams = { params: Promise.resolve({ tool: 'claude-code', sessionId: 's-1' }) }
  const SIGNATURE = '0123456789abcdef'
  const post = (body: unknown, headers: Record<string, string> = OWN_PAGE) =>
    postAnswer(new NextRequest(ANSWER_URL, { method: 'POST', headers, body: JSON.stringify(body) }), answerParams)

  /** A fake ingest: the session lookup answers with `source`; the answer route with `answer`. */
  function stubAnswerIngest(source: string, answer: { status: number; body: unknown }) {
    const fetchSpy = vi.fn(async (url: string) =>
      url.endsWith('/answer') ? Response.json(answer.body, { status: answer.status }) : Response.json({ id: 's-1', source }))
    vi.stubGlobal('fetch', fetchSpy)
    return fetchSpy
  }

  it('passes only the signature, the key and the text on, with the token', async () => {
    const fetchSpy = stubAnswerIngest('claude-code', { status: 200, body: { sent: true } })
    const res = await post({ signature: SIGNATURE, key: '3', text: 'Run the unit tests only', keys: 'Escape' })
    expect(await res.json()).toEqual({ sent: true })
    const [url, init] = fetchSpy.mock.calls[1] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:8078/api/v1/sessions/s-1/answer')
    expect(JSON.parse(String(init.body))).toEqual({ signature: SIGNATURE, key: '3', text: 'Run the unit tests only' })
    expect((init.headers as Record<string, string>)[CONTROL_TOKEN_HEADER]).toBe(TOKEN)
  })

  it("refuses another site, a bad key and a text of two lines without calling ingest, and passes ingest's reason on", async () => {
    const fetchSpy = stubAnswerIngest('claude-code', { status: 409, body: { error: 'The dialog changed. Look at it again, then answer.' } })
    expect((await post({ signature: SIGNATURE, key: '1' }, { host: '127.0.0.1:3030', origin: 'http://evil.example' })).status).toBe(403)
    expect((await post({ signature: SIGNATURE, key: 'Enter' })).status).toBe(400)
    expect((await post({ signature: SIGNATURE, key: '3', text: 'a\nb' })).status).toBe(400)
    expect((await post({ signature: 'x', key: '1' })).status).toBe(400)
    expect(fetchSpy).not.toHaveBeenCalled()
    const changed = await post({ signature: SIGNATURE, key: '1' })
    expect(changed.status).toBe(409)
    expect(await changed.json()).toEqual({ error: 'The dialog changed. Look at it again, then answer.' })
  })

  it('refuses a session of another tool', async () => {
    const fetchSpy = stubAnswerIngest('codex', { status: 200, body: { sent: true } })
    const res = await post({ signature: SIGNATURE, key: '1' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(fetchSpy.mock.calls.some(([url]) => String(url).endsWith('/answer'))).toBe(false)
  })
})

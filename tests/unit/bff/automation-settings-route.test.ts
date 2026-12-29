/**
 * Tests for the BFF automation settings routes.
 *
 * WHY: these values steer agents that run with no one watching. Only the
 * dashboard's own page may read or change them, a change must carry the
 * control token to ingest, a bad key must not reach the ingest path, and
 * ingest's reason must pass on with its status. fetch is stubbed: a fake ingest.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET } from '@/app/api/agent-tools/[tool]/automation/settings/[profile]/route'
import { DELETE, PUT } from '@/app/api/agent-tools/[tool]/automation/settings/[profile]/[key]/route'
import { CONTROL_TOKEN_HEADER } from '@/types/terminal'

const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin', 'Content-Type': 'application/json' }
const BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/automation/settings/personal'
const keyParams = (key: string) => ({ params: Promise.resolve({ tool: 'claude-code', profile: 'personal', key }) })
const put = (key: string, body: unknown, headers: Record<string, string> = OWN_PAGE) =>
  PUT(new Request(`${BASE}/${key}`, { method: 'PUT', headers, body: JSON.stringify(body) }) as unknown as NextRequest, keyParams(key))

beforeEach(() => vi.stubEnv('AGENTHIVE_CONTROL_TOKEN', 't'.repeat(32)))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('automation settings routes', () => {
  it('reads the settings for the own page only, with no token', async () => {
    const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ profile: 'personal', settings: [] }))
    vi.stubGlobal('fetch', fetchSpy)
    const params = { params: Promise.resolve({ tool: 'claude-code', profile: 'personal' }) }
    expect(await (await GET(new Request(BASE, { headers: OWN_PAGE }) as unknown as NextRequest, params)).json())
      .toEqual({ profile: 'personal', settings: [] })
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/api\/v1\/automation\/settings\/personal$/)
    expect(new Headers(fetchSpy.mock.calls[0][1]?.headers).has(CONTROL_TOKEN_HEADER)).toBe(false)
    const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example' }
    expect((await GET(new Request(BASE, { headers: cross }) as unknown as NextRequest, params)).status).toBe(403)
  })

  it('passes a change on with the control token and only the value, and ingest\'s reason with its status', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
      JSON.parse(String(init?.body)).value === 0
        ? Response.json({ error: 'Enter a number from 1 to 10' }, { status: 400 })
        : Response.json({ key: 'limits.pipelines', value: 3 }))
    vi.stubGlobal('fetch', fetchSpy)
    expect((await (await put('limits.pipelines', { value: 3, extra: 'x' })).json()).value).toBe(3)
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toMatch(/\/api\/v1\/automation\/settings\/personal\/limits\.pipelines$/)
    expect(JSON.parse(String(init?.body))).toEqual({ value: 3 })
    expect(new Headers(init?.headers).get(CONTROL_TOKEN_HEADER)).toBe('t'.repeat(32))
    const refused = await put('limits.pipelines', { value: 0 })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({ error: 'Enter a number from 1 to 10' })
  })

  it('refuses another page and a key that is not a setting key', async () => {
    const fetchSpy = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', fetchSpy)
    expect((await put('enabled', { value: true }, { host: '127.0.0.1:3030', origin: 'http://evil.example' })).status).toBe(403)
    expect((await put('..%2Fx', { value: true })).status).toBe(400)
    const del = await DELETE(new Request(`${BASE}/a.b.c`, { method: 'DELETE', headers: OWN_PAGE }) as unknown as NextRequest, keyParams('a.b.c'))
    expect(del.status).toBe(400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

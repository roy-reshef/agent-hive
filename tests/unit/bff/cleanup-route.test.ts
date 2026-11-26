/**
 * Tests for the BFF session cleanup routes.
 *
 * WHY: the PUT changes a profile's settings.json, so only the dashboard's own
 * page may send it, only a whole number or null passes, and ingest's reason
 * passes on with its status. fetch is stubbed: a fake ingest.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NextRequest } from 'next/server'
import { GET } from '@/app/api/agent-tools/[tool]/settings/cleanup/route'
import { PUT } from '@/app/api/agent-tools/[tool]/settings/cleanup/[profile]/route'

const OWN_PAGE = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin', 'Content-Type': 'application/json' }
const BASE = 'http://127.0.0.1:3030/api/agent-tools/claude-code/settings/cleanup'
const putParams = { params: Promise.resolve({ tool: 'claude-code', profile: 'personal' }) }
const put = (body: unknown, headers: Record<string, string> = OWN_PAGE) =>
  PUT(new Request(`${BASE}/personal`, { method: 'PUT', headers, body: JSON.stringify(body) }) as unknown as NextRequest, putParams)

afterEach(() => vi.unstubAllGlobals())

describe('cleanup settings routes', () => {
  it('reads the settings for the own page only', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ profiles: [] })))
    const params = { params: Promise.resolve({ tool: 'claude-code' }) }
    expect(await (await GET(new Request(BASE, { headers: OWN_PAGE }) as unknown as NextRequest, params)).json()).toEqual({ profiles: [] })
    const cross = { host: '127.0.0.1:3030', origin: 'http://evil.example' }
    expect((await GET(new Request(BASE, { headers: cross }) as unknown as NextRequest, params)).status).toBe(403)
  })

  it('passes a whole number or null on, and ingest\'s reason with its status', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
      JSON.parse(String(init?.body)).days === 7
        ? Response.json({ error: 'The settings file is not valid JSON' }, { status: 409 })
        : Response.json({ name: 'personal', settingsPath: '~/.claude-personal/settings.json', days: 365 }))
    vi.stubGlobal('fetch', fetchSpy)
    expect((await (await put({ days: 365 })).json()).days).toBe(365)
    expect(fetchSpy.mock.calls[0][0]).toMatch(/\/api\/v1\/settings\/cleanup\/personal$/)
    const refused = await put({ days: 7 })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'The settings file is not valid JSON' })
    expect((await put({ days: '30' })).status).toBe(400)
    expect((await put({ days: 1.5 })).status).toBe(400)
  })
})

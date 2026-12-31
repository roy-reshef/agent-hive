/**
 * Tests for the BFF of agent control (lib/agent-tools/agent-control-proxy.ts):
 * continue a session, start a new claude, create a folder, start a work item,
 * approve its plan and decide on the rules of its lessons, and delete a session.
 *
 * WHY: the browser may choose only the mode and the size. The folder and the
 * profile must come from ingest, which reads them from the session. Ingest's
 * status and reason must reach the dialog. A new claude and a new folder get
 * only the known fields, and only from a trusted request.
 */

import type { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IngestHttpError } from '@/lib/agent-tools/server-adapter'

const state = vi.hoisted(() => ({
  trusted: true,
  calls: [] as Array<{ path: string; method?: string; body?: unknown }>,
  answer: { status: 200, data: {} as unknown } as { status: number; data: unknown } | Error,
}))

vi.mock('@/lib/agent-tools/server-adapter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/agent-tools/server-adapter')>()),
  requireSourceScopedSession: vi.fn(async () => {}),
  requestIngest: vi.fn(async (path: string, options?: { method?: string; body?: unknown }) => {
    state.calls.push({ path, method: options?.method, body: options?.body })
    if (state.answer instanceof Error) throw state.answer
    return state.answer
  }),
}))
vi.mock('@/lib/agent-tools/terminal-server', () => ({
  isTrustedControlRequest: () => state.trusted,
  controlHeaders: () => ({ 'x-agenthive-token': 'token' }),
}))

import {
  approveFactoryPlan, continueOptions, continueSession, createAgentDir, decideFactoryRule, deleteSession, startFactoryItem, startNewAgent,
} from './agent-control-proxy'

const ID = '11a32a84-08c7-4a66-8789-da26afe3fd2e'
const post = (body: unknown) =>
  new Request('http://127.0.0.1:3030/x', { method: 'POST', body: JSON.stringify(body) }) as unknown as NextRequest
const get = () => new Request('http://127.0.0.1:3030/x') as unknown as NextRequest

afterEach(() => {
  state.trusted = true
  state.calls = []
  state.answer = { status: 200, data: {} }
})

describe('continueOptions', () => {
  it('asks ingest and passes its answer through', async () => {
    state.answer = { status: 200, data: { cwd: '/w/app', resumable: true } }
    const res = await continueOptions(get(), 'claude-code', ID)
    expect(await res.json()).toEqual({ cwd: '/w/app', resumable: true })
    expect(state.calls).toEqual([{ path: `/api/v1/sessions/${ID}/continue`, method: 'GET', body: undefined }])
  })

  it('passes on the status and reason of a refusal', async () => {
    state.answer = new IngestHttpError(409, 'The session folder no longer exists: /w/old')
    const res = await continueOptions(get(), 'claude-code', ID)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'The session folder no longer exists: /w/old' })
  })

  it('refuses an untrusted request, a bad tool and a bad id without asking ingest', async () => {
    state.trusted = false
    expect((await continueOptions(get(), 'claude-code', ID)).status).toBe(403)
    state.trusted = true
    expect((await continueOptions(get(), 'nope', ID)).status).toBe(400)
    expect((await continueOptions(get(), 'claude-code', 'a b')).status).toBe(400)
    expect(state.calls).toEqual([])
  })
})

describe('continueSession', () => {
  it('forwards only the mode and the size', async () => {
    state.answer = { status: 201, data: { name: 'claude-app-ab12' } }
    const res = await continueSession(post({ mode: 'resume', cols: 100, rows: 30, cwd: '/etc', profile: 'org' }), 'claude-code', ID)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ name: 'claude-app-ab12' })
    expect(state.calls).toEqual([
      { path: `/api/v1/sessions/${ID}/continue`, method: 'POST', body: { mode: 'resume', cols: 100, rows: 30 } },
    ])
  })

  it('refuses a missing or unknown mode without asking ingest', async () => {
    expect((await continueSession(post({ mode: 'fork' }), 'claude-code', ID)).status).toBe(400)
    expect((await continueSession(post(null), 'claude-code', ID)).status).toBe(400)
    expect(state.calls).toEqual([])
  })
})

describe('deleteSession', () => {
  it('asks ingest to delete the session, and passes on the reason of a refusal', async () => {
    state.answer = { status: 200, data: { deleted: true, sessions: 3 } }
    const res = await deleteSession(post({ sessionId: 'other' }), 'claude-code', ID)
    expect(await res.json()).toEqual({ deleted: true, sessions: 3 })
    expect(state.calls).toEqual([{ path: `/api/v1/sessions/${ID}/delete`, method: 'POST', body: {} }])

    state.answer = new IngestHttpError(409, 'A claude outside agenthive tmux may still write this session.')
    const refused = await deleteSession(post({}), 'claude-code', ID)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'A claude outside agenthive tmux may still write this session.' })
  })

  it('refuses a request from outside the dashboard without asking ingest', async () => {
    state.trusted = false
    expect((await deleteSession(post({}), 'claude-code', ID)).status).toBe(403)
    expect(state.calls).toEqual([])
  })
})

describe('startNewAgent', () => {
  it('forwards the task and the model with the other known fields only', async () => {
    state.answer = { status: 201, data: { name: 'claude-app-ab12' } }
    const body = { profile: 'personal', cwd: '~/dev/app', cols: 120, rows: 32, prompt: 'fix the bug', model: 'opus' }
    const res = await startNewAgent(post({ ...body, resume: ID }), 'claude-code')
    expect(res.status).toBe(201)
    expect(state.calls).toEqual([{ path: '/api/v1/agents', method: 'POST', body }])
  })
})

describe('createAgentDir', () => {
  it('forwards the folder and the name only, and passes on the reason of a refusal', async () => {
    state.answer = { status: 201, data: { name: 'new' } }
    const res = await createAgentDir(post({ path: '~/dev', name: 'new', recursive: true }), 'claude-code')
    expect(res.status).toBe(201)
    expect(state.calls).toEqual([{ path: '/api/v1/dirs', method: 'POST', body: { path: '~/dev', name: 'new' } }])

    state.answer = new IngestHttpError(409, '"new" already exists')
    const taken = await createAgentDir(post({ path: '~/dev', name: 'new' }), 'claude-code')
    expect(taken.status).toBe(409)
    expect(await taken.json()).toEqual({ error: '"new" already exists' })
  })

  it('refuses an untrusted request and a missing body without asking ingest', async () => {
    expect((await createAgentDir(post(null), 'claude-code')).status).toBe(400)
    state.trusted = false
    expect((await createAgentDir(post({ path: '~/dev', name: 'new' }), 'claude-code')).status).toBe(403)
    expect(state.calls).toEqual([])
  })
})

describe('startFactoryItem', () => {
  it('forwards only the known fields', async () => {
    state.answer = { status: 201, data: { name: 'claude-factory-RES-1-ab12', id: 'RES-1-ab12' } }
    const body = { profile: 'personal', folder: '/w/work', repo: '/w/work/app', initRepo: false, title: 'T', key: 'RES-1', link: '', details: 'd', cols: 100, rows: 30, configDir: '/etc' }
    const res = await startFactoryItem(post(body), 'claude-code')
    expect(res.status).toBe(201)
    expect(state.calls).toEqual([{
      path: '/api/v1/factory/items',
      method: 'POST',
      body: { profile: 'personal', title: 'T', key: 'RES-1', link: '', details: 'd', cols: 100, rows: 30 },
    }])
  })

  it('refuses an untrusted request without asking ingest', async () => {
    state.trusted = false
    expect((await startFactoryItem(post({ title: 'T' }), 'claude-code')).status).toBe(403)
    expect(state.calls).toEqual([])
  })
})

describe('approveFactoryPlan', () => {
  it('asks ingest for the item, and refuses a bad id without asking', async () => {
    state.answer = { status: 200, data: { started: true } }
    expect(await (await approveFactoryPlan(post({}), 'claude-code', 'RES-1-ab12')).json()).toEqual({ started: true })
    expect(state.calls).toEqual([{ path: '/api/v1/factory/items/RES-1-ab12/approve-plan', method: 'POST', body: {} }])
    state.calls = []
    expect((await approveFactoryPlan(post({}), 'claude-code', '../x')).status).toBe(400)
    expect(state.calls).toEqual([])
  })
})

describe('decideFactoryRule', () => {
  it('passes only the decision on, for an item id and a rule number', async () => {
    state.answer = { status: 200, data: { decided: 'approved' } }
    const res = await decideFactoryRule(post({ decision: 'approve', extra: 1 }), 'claude-code', 'RES-1-ab12', '7')
    expect(await res.json()).toEqual({ decided: 'approved' })
    expect(state.calls).toEqual([{ path: '/api/v1/factory/items/RES-1-ab12/rules/7', method: 'POST', body: { decision: 'approve' } }])
  })

  it('refuses a bad id, rule or decision without asking ingest', async () => {
    state.calls = []
    for (const [id, rule, body] of [['../x', '7', { decision: 'approve' }], ['RES-1', 'x', { decision: 'approve' }], ['RES-1', '7', { decision: 'yes' }]] as const) {
      expect((await decideFactoryRule(post(body), 'claude-code', id, rule)).status).toBe(400)
    }
    expect(state.calls).toEqual([])
  })
})

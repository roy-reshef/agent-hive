import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'
import Database from 'better-sqlite3'
import { sessionsRoutes } from '@/ingest/api/sessions'
import { closeDatabase, getDatabase, initSchema, openDatabase } from '@/ingest/db'
import { estimateModelCost } from '@/ingest/pricing/model-pricing'

describe('sessions API', () => {
  let dbPath: string

  beforeEach(() => {
    dbPath = join(tmpdir(), `sessions-api-test-${randomUUID()}.db`)
    openDatabase({ path: dbPath })
    initSchema()
  })

  afterEach(() => {
    closeDatabase()
    rmSync(dbPath, { force: true })
    rmSync(`${dbPath}-shm`, { force: true })
    rmSync(`${dbPath}-wal`, { force: true })
  })

  it('sorts by user-facing activity timestamps for updated_at (excluding last_sync_at)', async () => {
    const db = getDatabase()
    const insert = db.prepare(`
      INSERT INTO sessions (
        id, source, project, name, started_at, ended_at, status,
        message_count, user_message_count, total_output_tokens, has_tool_calls,
        parser_malformed_lines, is_truncated, termination_status,
        file_path, file_mtime, last_sync_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    insert.run(
      'older-start-recent-sync',
      'claude-code',
      '/project',
      'Recent sync',
      '2024-01-01T00:00:00.000Z',
      null,
      'idle',
      1,
      1,
      0,
      0,
      0,
      0,
      '',
      '/tmp/recent.jsonl',
      '2024-01-01T00:00:00.000Z',
      '2026-05-07T11:00:00.000Z',
    )
    insert.run(
      'newer-start-stale-sync',
      'claude-code',
      '/project',
      'Stale sync',
      '2025-01-01T00:00:00.000Z',
      null,
      'idle',
      1,
      1,
      0,
      0,
      0,
      0,
      '',
      '/tmp/stale.jsonl',
      '2025-01-01T00:00:00.000Z',
      '2025-01-01T00:00:00.000Z',
    )

    const response = await sessionsRoutes.request(
      'http://localhost/api/v1/sessions?source=claude-code&sort=updated_at&order=desc',
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.sessions.map((session: { id: string }) => session.id)).toEqual([
      'newer-start-stale-sync',
      'older-start-recent-sync',
    ])
    expect(body.sessions[0].updatedAt).toBe('2025-01-01T00:00:00.000Z')
  })

  describe('Subagent filtering via relationship_type', () => {
    function insertSessionRow(
      db: Database.Database,
      id: string,
      source: string,
      relationshipType: string,
      parentSessionId: string | null,
      rootSessionId: string | null,
    ) {
      db.prepare(`
        INSERT INTO sessions (
          id, source, project, name, started_at, ended_at, status,
          message_count, user_message_count, total_output_tokens, has_tool_calls,
          parser_malformed_lines, is_truncated, termination_status,
          file_path, relationship_type, parent_session_id, root_session_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, source, '/project', `${id} name`,
        '2024-01-01T00:00:00.000Z', null, 'idle',
        1, 1, 0, 0, 0, 0, '',
        `/tmp/${id}.jsonl`, relationshipType, parentSessionId, rootSessionId,
      )
    }

    it('hides subagents by default when source=claude-code', async () => {
      const db = getDatabase()
      insertSessionRow(db, 'claude-root-001', 'claude-code', 'root', null, null)
      insertSessionRow(db, 'claude-child-001', 'claude-code', 'subagent', 'claude-root-001', 'claude-root-001')

      const response = await sessionsRoutes.request(
        'http://localhost/api/v1/sessions?source=claude-code',
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.sessions.map((s: { id: string }) => s.id)).toEqual(['claude-root-001'])
      expect(body.pagination.total).toBe(1)
    })

    it('includes subagents when includeChildren=true', async () => {
      const db = getDatabase()
      insertSessionRow(db, 'claude-root-002', 'claude-code', 'root', null, null)
      insertSessionRow(db, 'claude-child-002', 'claude-code', 'subagent', 'claude-root-002', 'claude-root-002')

      const response = await sessionsRoutes.request(
        'http://localhost/api/v1/sessions?source=claude-code&includeChildren=true',
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.sessions.map((s: { id: string }) => s.id).sort()).toEqual(
        ['claude-root-002', 'claude-child-002'].sort(),
      )
      expect(body.pagination.total).toBe(2)
    })
  })

  describe('table query support', () => {
    function insertTableSession(
      db: Database.Database,
      id: string,
      overrides: {
        name?: string
        project?: string
        source?: string
        startedAt?: string
        endedAt?: string | null
        status?: string
        gitBranch?: string | null
        inputTokens?: number
        outputTokens?: number
        totalTokens?: number
        truncated?: boolean
      } = {},
    ) {
      db.prepare(`
        INSERT INTO sessions (
          id, source, project, name, started_at, ended_at, status,
          message_count, user_message_count, total_output_tokens, total_input_tokens,
          total_tokens, has_tool_calls, parser_malformed_lines, is_truncated,
          termination_status, file_path, git_branch
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        overrides.source ?? 'claude-code',
        overrides.project ?? '/workspace/table',
        overrides.name ?? `${id} title`,
        overrides.startedAt ?? '2026-05-17T00:00:00.000Z',
        overrides.endedAt ?? '2026-05-17T00:02:00.000Z',
        overrides.status ?? 'idle',
        2,
        1,
        overrides.outputTokens ?? 20,
        overrides.inputTokens ?? 10,
        overrides.totalTokens ?? ((overrides.inputTokens ?? 10) + (overrides.outputTokens ?? 20)),
        1,
        0,
        overrides.truncated ? 1 : 0,
        '',
        `/tmp/${id}.jsonl`,
        overrides.gitBranch ?? 'feat/table',
      )
    }

    function insertUserMessage(db: Database.Database, sessionId: string, content: string, model = 'claude-sonnet-4-6') {
      db.prepare(`
        INSERT INTO messages (
          id, session_id, ordinal, role, content, timestamp, model,
          has_tool_use, source_file
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `${sessionId}-m1`,
        sessionId,
        1,
        'user',
        content,
        '2026-05-17T00:00:00.000Z',
        model,
        0,
        `/tmp/${sessionId}.jsonl`,
      )
    }

    it('filters by backend search and returns row enrichment fields', async () => {
      const db = getDatabase()
      insertTableSession(db, 'search-match', {
        name: 'Wire indexed sessions table',
        gitBranch: 'feat/backend-filter',
        inputTokens: 1_000,
        outputTokens: 2_000,
      })
      insertTableSession(db, 'search-other', { name: 'Unrelated session' })
      insertUserMessage(db, 'search-match', 'Add backend search and activity sorting for the sessions table.')
      insertUserMessage(db, 'search-other', 'Nothing to see here.', 'unknown-model')
      db.prepare(`
        INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, category, input_json, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run('search-match', 1, 'tool-1', 'rg', 'Grep', '{}', 'success')
      db.prepare(`
        INSERT INTO subagent_links (session_id, subagent_session_id, subagent_source, relationship, message_ordinal)
        VALUES (?, ?, ?, ?, ?)
      `).run('search-match', 'child-session', 'claude-code', 'spawned', 1)

      // Search matches the session name, project and id, not the message text.
      const response = await sessionsRoutes.request(
        'http://localhost/api/v1/sessions?source=claude-code&q=indexed%20sessions',
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.pagination.total).toBe(1)
      expect(body.sessions[0]).toMatchObject({
        id: 'search-match',
        model: 'claude-sonnet-4-6',
        gitBranch: 'feat/backend-filter',
        inputTokens: 1_000,
        outputTokens: 2_000,
        activityCounts: {
          toolCalls: 1,
          subagents: 1,
        },
      })
      expect(body.sessions[0].summary).toContain('backend search')
      expect(body.sessions[0].estimatedCost).toBeGreaterThan(0)
    })

    it('normalizes provider-prefixed model labels in session rows', async () => {
      const db = getDatabase()
      insertTableSession(db, 'prefixed-model', {
        name: 'Prefixed model session',
        inputTokens: 800,
        outputTokens: 1200,
        totalTokens: 2000,
      })
      insertUserMessage(db, 'prefixed-model', 'Normalize this model', 'anthropic/claude-opus-4-7')

      const response = await sessionsRoutes.request(
        'http://localhost/api/v1/sessions?source=claude-code',
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.sessions[0]).toMatchObject({
        id: 'prefixed-model',
        model: 'claude-opus-4-7',
      })
      expect(body.sessions[0].estimatedCost).toBeGreaterThan(0)
    })

    it('sorts by activity count on the backend', async () => {
      const db = getDatabase()
      insertTableSession(db, 'low-activity')
      insertTableSession(db, 'high-activity')
      insertUserMessage(db, 'low-activity', 'small')
      insertUserMessage(db, 'high-activity', 'busy')
      const insertTool = db.prepare(`
        INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, category, input_json, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      insertTool.run('low-activity', 1, 'low-tool', 'read', 'Read', '{}', 'success')
      insertTool.run('high-activity', 1, 'high-tool-1', 'rg', 'Grep', '{}', 'success')
      insertTool.run('high-activity', 1, 'high-tool-2', 'edit', 'Edit', '{}', 'success')

      const response = await sessionsRoutes.request(
        'http://localhost/api/v1/sessions?source=claude-code&sort=activity&order=desc',
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.sessions.map((s: { id: string }) => s.id).slice(0, 2)).toEqual([
        'high-activity',
        'low-activity',
      ])
    })

    // WHY: the list follows the header period with the overview's rule: a
    // session counts when it has a message in the period, also when it
    // started earlier.
    it('lists only sessions with a message in the window', async () => {
      const db = getDatabase()
      const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()
      insertTableSession(db, 'active-today', { startedAt: iso(20) })
      insertTableSession(db, 'quiet-since-last-week', { startedAt: iso(10) })
      const message = db.prepare(`
        INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, model, has_tool_use, source_file)
        VALUES (?, ?, 1, 'user', 'hi', ?, 'claude-opus-5-5', 0, '/tmp/x.jsonl')
      `)
      message.run('m-today', 'active-today', iso(0))
      message.run('m-old', 'quiet-since-last-week', iso(10))

      const ids = async (query: string) => {
        const body = await (await sessionsRoutes.request(`http://localhost/api/v1/sessions?source=claude-code${query}`)).json()
        return body.sessions.map((s: { id: string }) => s.id).sort()
      }
      expect(await ids('&window=today')).toEqual(['active-today'])
      expect(await ids('&window=30d')).toEqual(['active-today', 'quiet-since-last-week'])
      expect(await ids('&window=all')).toEqual(['active-today', 'quiet-since-last-week'])
      expect((await sessionsRoutes.request('http://localhost/api/v1/sessions?window=90d')).status).toBe(400)
    })

    it('filters by the truncated table state', async () => {
      const db = getDatabase()
      insertTableSession(db, 'truncated-session', { truncated: true })
      insertTableSession(db, 'normal-session')
      insertUserMessage(db, 'truncated-session', 'truncated')
      insertUserMessage(db, 'normal-session', 'normal')

      const response = await sessionsRoutes.request(
        'http://localhost/api/v1/sessions?source=claude-code&status=truncated',
      )
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.sessions.map((s: { id: string }) => s.id)).toEqual(['truncated-session'])
      expect(body.pagination.total).toBe(1)
    })
  })

  // WHY: a session can switch models; each model's tokens need that model's price.
  describe('session cost per model', () => {
    const at = '2026-05-17T00:00:00.000Z'

    function insertSwitchingSession(db: Database.Database) {
      db.prepare(`
        INSERT INTO sessions (id, source, source_session_id, project, started_at, status, total_input_tokens, total_output_tokens, total_tokens, file_path)
        VALUES ('switch', 'claude-code', 'switch', '/p', ?, 'idle', 1010000, 101000, 1111000, '/tmp/switch.jsonl')
      `).run(at)
      // The latest message is Haiku: pricing all tokens at the latest model would price them as Haiku.
      db.prepare(`
        INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, model)
        VALUES ('switch-1', 'switch', 1, 'assistant', 'x', ?, 'claude-haiku-5-5')
      `).run(at)
      const daily = db.prepare(`
        INSERT INTO session_token_daily (session_id, source, project, usage_date, model, attribution, input_tokens, output_tokens, total_tokens)
        VALUES ('switch', 'claude-code', '/p', '2026-05-17', ?, 'message', ?, ?, ?)
      `)
      daily.run('claude-opus-5-5', 1_000_000, 100_000, 1_100_000)
      daily.run('claude-haiku-5-5', 10_000, 1_000, 11_000)
    }

    it('prices each model at its own price in the list and the session page', async () => {
      insertSwitchingSession(getDatabase())
      const expected = estimateModelCost('claude-opus-5-5', { inputTokens: 1_000_000, outputTokens: 100_000 }).cost!
        + estimateModelCost('claude-haiku-5-5', { inputTokens: 10_000, outputTokens: 1_000 }).cost!

      const list = await (await sessionsRoutes.request('http://localhost/api/v1/sessions?source=claude-code')).json()
      const detail = await (await sessionsRoutes.request('http://localhost/api/v1/sessions/switch')).json()

      for (const session of [list.sessions[0], detail]) {
        expect(session.estimatedCost).toBeCloseTo(expected, 4)
        expect(session.costPricingStatus).toBe('priced')
      }
    })

    // WHY: Claude Code has no reported cost, so sorting in SQL left the update order.
    it('sorts by the priced cost, with unknown cost last, and pages after sorting', async () => {
      const db = getDatabase()
      // Updated order: cheap (newest), none, mid, dear (oldest).
      const insert = db.prepare(`
        INSERT INTO sessions (id, source, project, started_at, ended_at, status, total_input_tokens, file_path)
        VALUES (?, 'claude-code', '/p', ?, ?, 'idle', ?, ?)
      `)
      const daily = db.prepare(`
        INSERT INTO session_token_daily (session_id, source, project, usage_date, model, attribution, input_tokens, total_tokens)
        VALUES (?, 'claude-code', '/p', '2026-05-17', 'claude-opus-5-5', 'message', ?, ?)
      `)
      const sessions: Array<[string, string, number]> = [['cheap', '04', 1_000], ['none', '03', 0], ['mid', '02', 100_000], ['dear', '01', 1_000_000]]
      for (const [id, hour, tokens] of sessions) {
        insert.run(id, `2026-05-17T${hour}:00:00.000Z`, `2026-05-17T${hour}:30:00.000Z`, tokens, `/tmp/${id}.jsonl`)
        if (tokens > 0) daily.run(id, tokens, tokens)
      }
      const ids = async (query: string) => {
        const body = await (await sessionsRoutes.request(`http://localhost/api/v1/sessions?source=claude-code&sort=cost&${query}`)).json()
        return body.sessions.map((session: { id: string }) => session.id)
      }

      expect(await ids('order=desc')).toEqual(['dear', 'mid', 'cheap', 'none'])
      expect(await ids('order=asc')).toEqual(['cheap', 'mid', 'dear', 'none'])
      expect(await ids('order=desc&limit=2&offset=1')).toEqual(['mid', 'cheap'])
    })
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const parseClaudeSession = vi.fn();

vi.mock('@/ingest/providers/claude-code/parser', () => ({
  parseClaudeSession,
}));

function mockClaudeParse(sessionId: string) {
  parseClaudeSession.mockResolvedValue({
    session: {
      id: sessionId,
      source: 'claude-code',
      project: 'test',
      startedAt: '2026-05-14T00:00:00.000Z',
      endedAt: null,
      status: 'idle',
      metrics: {
        messageCount: 0,
        userMessageCount: 0,
        totalTokens: 0,
        hasToolCalls: false,
        parserMalformedLines: 0,
        isTruncated: false,
      },
      turns: [],
    },
    messages: [],
    activities: [],
    errors: [],
    warnings: [],
  });
}

async function createClaudeFile(root: string, name: string, content = '{"type":"test"}\n') {
  const filePath = path.join(root, '-tmp-test-project', name);
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, content);
  return filePath;
}

describe('sync performance behavior', () => {
  let tempDir: string;
  let dbPath: string;
  let claudeRoot: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sync-performance-'));
    dbPath = path.join(tempDir, 'ingest.db');
    claudeRoot = path.join(tempDir, 'claude', 'projects');
    process.env.INGEST_DB_PATH = dbPath;
    process.env.CLAUDE_PROFILES = `test=${path.dirname(claudeRoot)}`;
    mockClaudeParse('claude-test-session');
  });

  afterEach(async () => {
    try {
      const { closeDatabase } = await import('@/ingest/db');
      closeDatabase();
    } catch {
      // Database may not be open if a test failed early.
    }
    delete process.env.INGEST_DB_PATH;
    delete process.env.CLAUDE_PROFILES;
    await fsp.rm(tempDir, { recursive: true, force: true });
  });

  it('syncPaths parses only matching changed session files', async () => {
    const filePath = await createClaudeFile(claudeRoot, 'changed.jsonl');
    const ignored = await createClaudeFile(claudeRoot, 'notes.md');
    const { openDatabase, initSchema } = await import('@/ingest/db');
    const { syncPaths } = await import('@/ingest/sync/index');
    openDatabase({ path: dbPath });
    initSchema();

    const result = await syncPaths('claude-code', [filePath, ignored]);

    expect(parseClaudeSession).toHaveBeenCalledTimes(1);
    expect(parseClaudeSession.mock.calls[0][0]).toBe(filePath);
    expect(result.metrics?.filesConsidered).toBe(1);
    expect(result.metrics?.filesParsed).toBe(1);
  });

  it('pre-parse skip avoids parser work for unchanged files', async () => {
    const filePath = await createClaudeFile(claudeRoot, 'unchanged.jsonl', '{"stable":true}\n');
    const stats = fs.statSync(filePath);
    const { openDatabase, initSchema, getDatabase } = await import('@/ingest/db');
    const { syncPaths } = await import('@/ingest/sync/index');
    const PARSER_CACHE_VERSION = (await import('@/ingest/providers/claude-code')).claudeCodeProvider.parserVersion;
    openDatabase({ path: dbPath });
    initSchema();

    // The file cursor is the one skip check: same size, mtime and identity.
    getDatabase().prepare(`
      INSERT INTO sessions (id, source, project, status, file_path) VALUES (?, 'claude-code', 'test', 'idle', ?)
    `).run('claude-test-session', filePath);
    getDatabase().prepare(`
      INSERT INTO ingest_file_cursors (
        source_type, file_path, session_id, file_size, file_mtime, file_inode, file_device,
        parser_version, provider_state, last_message_ordinal, last_turn_index
      ) VALUES ('claude-code', ?, 'claude-test-session', ?, ?, ?, ?, ?, ?, -1, -1)
    `).run(
      filePath,
      stats.size,
      new Date(stats.mtimeMs).toISOString(),
      stats.ino,
      stats.dev,
      PARSER_CACHE_VERSION,
      JSON.stringify({ offset: stats.size, line: 1 })
    );

    const result = await syncPaths('claude-code', [filePath]);

    expect(parseClaudeSession).not.toHaveBeenCalled();
    expect(result.metrics?.filesConsidered).toBe(1);
    expect(result.metrics?.filesSkippedBeforeParse).toBe(1);
    expect(result.metrics?.filesParsed).toBe(0);
  });

  it('force=true bypasses pre-parse skip', async () => {
    const filePath = await createClaudeFile(claudeRoot, 'force.jsonl', '{"stable":true}\n');
    const stats = fs.statSync(filePath);
    const { openDatabase, initSchema, getDatabase } = await import('@/ingest/db');
    const { syncPaths } = await import('@/ingest/sync/index');
    const PARSER_CACHE_VERSION = (await import('@/ingest/providers/claude-code')).claudeCodeProvider.parserVersion;
    openDatabase({ path: dbPath });
    initSchema();

    getDatabase().prepare(`
      INSERT INTO sessions (
        id, source, project, status, message_count, user_message_count,
        has_tool_calls, file_path, file_size, file_mtime, file_hash, last_sync_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'force-session',
      'claude-code',
      'test',
      'idle',
      0,
      0,
      0,
      filePath,
      stats.size,
      new Date(stats.mtimeMs).toISOString(),
      `${PARSER_CACHE_VERSION}:claude-code:anyhash`,
      '2026-05-14T00:00:01.000Z'
    );

    await syncPaths('claude-code', [filePath], { force: true });

    expect(parseClaudeSession).toHaveBeenCalledTimes(1);
  });

  it('computeFileHash does not use whole-file readFileSync', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'ingest', 'sync', 'session-writer.ts'), 'utf-8');
    const functionBody = source.match(/export function computeFileHash[\s\S]*?\n}/)?.[0] ?? '';

    expect(functionBody).not.toContain('readFileSync');
    expect(functionBody).toContain('readSync');
  });

  it('session display name extraction avoids full-message string transforms', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'ingest', 'providers', 'claude-code', 'session-name.ts'), 'utf-8');
    const start = source.indexOf('function deriveDisplayNameFromUserMessage');
    const end = source.indexOf('/**\n * Extract project path', start);
    const functionSection = source.slice(start, end);

    expect(functionSection).toContain('boundedTrimmedPreview(content)');
    expect(functionSection).not.toContain('content.trim()');
    expect(functionSection).not.toContain('[\\s\\S]');
    expect(functionSection).not.toContain(".split('\\n')");
  });

  it('derives a session name from a bounded preview of a large user message', async () => {
    const filePath = await createClaudeFile(claudeRoot, 'large-user-message.jsonl');
    parseClaudeSession.mockResolvedValueOnce({
      session: {
        id: 'large-user-message-session',
        source: 'claude-code',
        project: 'test',
        startedAt: '2026-05-14T00:00:00.000Z',
        endedAt: null,
        status: 'idle',
        metrics: {
          messageCount: 1,
          userMessageCount: 1,
          totalTokens: 0,
          hasToolCalls: false,
          parserMalformedLines: 0,
          isTruncated: false,
        },
        turns: [],
      },
      messages: [
        {
          id: 'msg-1',
          ordinal: 0,
          role: 'user',
          content: `请总结这个项目\n${'x'.repeat(1024 * 1024)}`,
          timestamp: '2026-05-14T00:00:00.000Z',
          sourceMetadata: {},
        },
      ],
      activities: [],
      errors: [],
      warnings: [],
    });
    const { openDatabase, initSchema, getDatabase } = await import('@/ingest/db');
    const { syncPaths } = await import('@/ingest/sync/index');
    openDatabase({ path: dbPath });
    initSchema();

    const result = await syncPaths('claude-code', [filePath]);

    expect(result.errors).toEqual([]);
    const row = getDatabase().prepare('SELECT name FROM sessions WHERE id = ?').get('large-user-message-session') as {
      name: string;
    };
    expect(row.name).toBe('请总结这个项目');
  });
});

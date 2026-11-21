import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { parseClaudeSession, parseClaudeSessionAppend } from '@/ingest/providers/claude-code/parser';
import { readClaudeCursorState, RECENT_UUID_LIMIT } from '@/ingest/providers/claude-code/cursor';
import type { IncrementalParseDelta, IncrementalParseOptions } from '@/ingest/parser/types';

describe('Claude incremental parser', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'claude-incremental-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('parses only appended Claude user and assistant lines', async () => {
    const historical = '{bad historical json}\n';
    const appended = [
      JSON.stringify(claudeLine('user-1', 'user', 'Hello')),
      JSON.stringify(claudeLine('assistant-1', 'assistant', 'Hi there')),
      '',
    ].join('\n');
    const filePath = writeJsonl('append.jsonl', historical + appended);

    const delta = await append(filePath, baseOptions({ offset: Buffer.byteLength(historical), line: 1 }));

    expect(delta.requiresFullReparse).toBeFalsy();
    expect(delta.errors).toEqual([]);
    expect(delta.messages.map((message) => message.content)).toEqual(['Hello', 'Hi there']);
    expect(delta.messages.map((message) => message.ordinal)).toEqual([0, 1]);
    expect(delta.cursorUpdate.state).toMatchObject({ offset: Buffer.byteLength(historical + appended), line: 3 });
  });

  it('skips appended api-request-blob lines and still advances past them', async () => {
    const appended = [
      JSON.stringify(claudeLine('assistant-1', 'assistant', 'Hi there')),
      JSON.stringify({
        type: 'api-request-blob',
        sessionId: 'session-1',
        hash: 'b'.repeat(64),
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', name: 'Read', id: 'tool-1', input: {} }],
        },
      }),
      '',
    ].join('\n');
    const filePath = writeJsonl('blob.jsonl', appended);

    const delta = await append(filePath, baseOptions());

    expect(delta.requiresFullReparse).toBeFalsy();
    expect(delta.messages.map((message) => message.content)).toEqual(['Hi there']);
    expect(delta.toolCalls).toEqual([]);
    expect(delta.cursorUpdate.state).toMatchObject({ line: 2 });
  });

  it('does not parse or advance into a trailing partial Claude line', async () => {
    const complete = `${JSON.stringify(claudeLine('user-1', 'user', 'Complete'))}\n`;
    const partial = '{"uuid":"partial","type":"assistant","message":';
    const filePath = writeJsonl('partial.jsonl', complete + partial);

    const delta = await append(filePath, baseOptions());

    expect(delta.messages).toHaveLength(1);
    expect(delta.messages[0].content).toBe('Complete');
    expect(delta.cursorUpdate.state).toMatchObject({ offset: Buffer.byteLength(complete), line: 1, openRecord: false });
  });

  it('does not use a lossy encoded Claude project fallback during append', async () => {
    const filePath = writeJsonl(
      'encoded-project-append.jsonl',
      `${JSON.stringify(claudeLine('assistant-1', 'assistant', 'No cwd here'))}\n`
    );

    const delta = await append(filePath, baseOptions(), '//Users/example/Work/ai/dashboard/projects');

    expect(delta.sessionPatch.project).toBeUndefined();
  });

  it('promotes appended Claude cwd metadata to the session project', async () => {
    const cwd = '/Users/example/Work/ai-dashboard-projects/agent-hive-dashboard';
    const filePath = writeJsonl(
      'cwd-append.jsonl',
      `${JSON.stringify({ ...claudeLine('assistant-1', 'assistant', 'Has cwd'), cwd })}\n`
    );

    const delta = await append(filePath, baseOptions(), 'default');

    expect(delta.sessionPatch.cwd).toBe(cwd);
    expect(delta.sessionPatch.project).toBe(cwd);
  });

  it('represents a Claude tool result for a known previous tool call', async () => {
    const line = JSON.stringify({
      uuid: 'tool-result-1',
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_known', content: 'done', is_error: false },
        ],
      },
      timestamp: '2026-05-15T00:00:00.000Z',
    });
    const filePath = writeJsonl('known-tool-result.jsonl', `${line}\n`);

    const delta = await append(filePath, { ...baseOptions({ turnId: 'turn-0' }), startTurnIndex: 0 });

    expect(delta.requiresFullReparse).toBeFalsy();
    expect(delta.toolResultEvents).toHaveLength(1);
    expect(delta.toolResultEvents[0]).toMatchObject({ toolId: 'toolu_known', status: 'success' });
    expect(delta.toolResultEvents[0].event.content).toBe('done');
    expect(delta.messages[0].role).toBe('tool_result');
  });

  it('marks an error result of an earlier tool call as an error', async () => {
    const line = JSON.stringify({
      uuid: 'tool-result-err',
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content: 'denied', is_error: true }] },
    });
    const filePath = writeJsonl('error-tool-result.jsonl', `${line}\n`);

    const delta = await append(filePath, { ...baseOptions({ turnId: 'turn-0' }), startTurnIndex: 0 });

    expect(delta.toolResultEvents[0]).toMatchObject({ toolId: 'toolu_x', status: 'error', error: 'denied' });
  });

  it('returns null when no new record is complete', async () => {
    const complete = `${JSON.stringify(claudeLine('user-1', 'user', 'Complete'))}\n`;
    const filePath = writeJsonl('waiting.jsonl', complete + '{"uuid":"partial"');

    await expect(parseClaudeSessionAppend(filePath, 'project', baseOptions({ offset: Buffer.byteLength(complete), line: 1 })))
      .resolves.toBeNull();
  });

  it('reads a valid last line without a newline, then skips the newline that closes it', async () => {
    const first = JSON.stringify(claudeLine('user-1', 'user', 'No newline yet'));
    const filePath = writeJsonl('open-record.jsonl', first);

    const delta = await append(filePath, baseOptions());
    expect(delta.messages.map((message) => message.content)).toEqual(['No newline yet']);
    expect(delta.cursorUpdate.state).toMatchObject({ offset: Buffer.byteLength(first), line: 1, openRecord: true });

    // The writer adds the newline and the next record: line numbers go on from 1.
    appendFileSync(filePath, `\n${JSON.stringify(claudeLine('assistant-1', 'assistant', 'Next'))}\n`);
    const next = await append(filePath, {
      ...baseOptions(delta.cursorUpdate.state as Record<string, unknown>),
      startOrdinal: 1,
      startTurnIndex: 0,
    });
    expect(next.messages.map((message) => [message.content, message.sourceMetadata.sourceLine])).toEqual([['Next', 2]]);
    expect(next.cursorUpdate.state).toMatchObject({ line: 2, openRecord: false });
  });

  it('moves the cursor when only the closing newline of an open record was added', async () => {
    const first = JSON.stringify(claudeLine('user-1', 'user', 'Closed later'));
    const filePath = writeJsonl('close-only.jsonl', `${first}\n`);

    const delta = await append(filePath, baseOptions({ offset: Buffer.byteLength(first), line: 1, openRecord: true }));

    expect(delta.messages).toEqual([]);
    expect(delta.cursorUpdate.state).toMatchObject({ offset: Buffer.byteLength(first) + 1, line: 1, openRecord: false });
  });

  it('drops a line whose uuid is in the recent uuids, as the full parser does', async () => {
    const filePath = writeJsonl('dup.jsonl', `${JSON.stringify(claudeLine('msg-1', 'assistant', 'rewrite'))}\n`);

    const delta = await append(filePath, baseOptions({ recentUuids: ['msg-1'] }));

    expect(delta.messages).toEqual([]);
    expect(delta.warnings[0]).toContain('duplicate UUID msg-1');
  });

  it('asks for a full parse when the state is not valid or the file is shorter than it', async () => {
    const filePath = writeJsonl('short.jsonl', '{}\n');

    const invalid = await append(filePath, { ...baseOptions(), state: { offset: -1 } });
    expect(invalid).toMatchObject({ requiresFullReparse: true, fallbackReason: 'invalid_cursor_state' });

    const truncated = await append(filePath, baseOptions({ offset: 100, line: 5 }));
    expect(truncated).toMatchObject({ requiresFullReparse: true, fallbackReason: 'truncated' });
  });

  function writeJsonl(name: string, content: string): string {
    const filePath = join(tempDir, name);
    writeFileSync(filePath, content);
    return filePath;
  }

  function baseOptions(state: Record<string, unknown> = {}): IncrementalParseOptions {
    return {
      state: { offset: 0, line: 0, recentUuids: [], ...state },
      startOrdinal: 0,
      startTurnIndex: -1,
      parserVersion: 'test-parser',
    };
  }

  /** Append parse that must return a delta (not null). */
  async function append(filePath: string, options: IncrementalParseOptions, project = 'project'): Promise<IncrementalParseDelta> {
    const delta = await parseClaudeSessionAppend(filePath, project, options);
    if (!delta) throw new Error('expected a delta, got null');
    return delta;
  }

  function claudeLine(uuid: string, role: 'user' | 'assistant', content: string) {
    return {
      uuid,
      type: role,
      message: { role, content },
      timestamp: '2026-05-15T00:00:00.000Z',
    };
  }
});

describe('readClaudeCursorState', () => {
  it('reads a stored state and fills defaults', () => {
    expect(readClaudeCursorState({ offset: 10, line: 2, turnId: 't', recentUuids: ['a', 3] })).toEqual({
      offset: 10, line: 2, openRecord: false, turnId: 't', recentUuids: ['a'], titleRank: 0,
    });
    expect(readClaudeCursorState({ offset: 10, line: 2, recentUuids: [], titleRank: 3 })?.titleRank).toBe(3);
  });

  it('rejects a missing state or a bad offset or line', () => {
    expect(readClaudeCursorState(null)).toBeUndefined();
    expect(readClaudeCursorState({ offset: -1, line: 0 })).toBeUndefined();
    expect(readClaudeCursorState({ offset: 1.5, line: 0 })).toBeUndefined();
    expect(readClaudeCursorState({ offset: 0 })).toBeUndefined();
  });

  it('a full parse keeps the last RECENT_UUID_LIMIT uuids and the read offset in its state', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-state-'));
    const lines = Array.from({ length: RECENT_UUID_LIMIT + 8 }, (_, i) =>
      JSON.stringify({ uuid: `u-${i}`, type: 'assistant', message: { role: 'assistant', content: `m${i}` } }));
    const filePath = join(dir, 's.jsonl');
    writeFileSync(filePath, lines.join('\n') + '\n');

    const result = await parseClaudeSession(filePath, 'project');
    const state = readClaudeCursorState(result.cursorState);

    expect(state?.recentUuids).toHaveLength(RECENT_UUID_LIMIT);
    expect(state?.recentUuids.at(-1)).toBe(`u-${RECENT_UUID_LIMIT + 7}`);
    expect(state).toMatchObject({ offset: Buffer.byteLength(lines.join('\n') + '\n'), line: lines.length, openRecord: false });
    rmSync(dir, { recursive: true, force: true });
  });
});

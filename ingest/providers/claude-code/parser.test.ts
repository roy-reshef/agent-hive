/**
 * Tests of the one record loop that the full and the append Claude parse share.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseClaudeSession, parseClaudeSessionAppend } from './parser';

let dir: string;
let file: string;

/** One JSONL line of a Claude record. */
const line = (record: Record<string, unknown>) => `${JSON.stringify(record)}\n`;
const user = (uuid: string, text: string) =>
  line({ uuid, type: 'user', timestamp: '2026-01-01T00:00:00Z', message: { role: 'user', content: text } });
const assistantTool = (uuid: string, toolId: string) => line({
  uuid, type: 'assistant', timestamp: '2026-01-01T00:00:01Z',
  message: { role: 'assistant', content: [{ type: 'tool_use', id: toolId, name: 'Bash', input: { command: 'ls' } }] },
});
const toolResult = (uuid: string, toolId: string) => line({
  uuid, type: 'user', timestamp: '2026-01-01T00:00:02Z',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: 'out' }] },
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-loop-'));
  file = path.join(dir, 'session.jsonl');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Full-parse the first part, append the rest, and append-parse it. */
async function appendAfter(head: string, tail: string, override: Record<string, unknown> = {}) {
  fs.writeFileSync(file, head);
  const first = await parseClaudeSession(file, 'p');
  fs.appendFileSync(file, tail);
  return parseClaudeSessionAppend(file, 'p', {
    state: { ...first.cursorState, ...override },
    startOrdinal: first.messages.length,
    startTurnIndex: Math.max(-1, ...first.messages.map((m) => m.turnIndex ?? -1)),
    sessionId: first.session.id,
    parserVersion: 'test',
  });
}

describe('shared Claude record loop', () => {
  it('gives the same messages to an append as to a full parse', async () => {
    const head = user('u1', 'hello') + assistantTool('a1', 't1');
    const tail = toolResult('r1', 't1') + user('u2', 'next');
    const delta = await appendAfter(head, tail);
    const full = await parseClaudeSession(file, 'p');
    expect(delta?.requiresFullReparse).toBeUndefined();
    expect(delta?.messages).toEqual(full.messages.slice(2));
  });

  it('hands a result for an earlier read to the writer, and warns in a full parse', async () => {
    const delta = await appendAfter(user('u1', 'hello') + assistantTool('a1', 't1'), toolResult('r1', 't1'));
    expect(delta?.toolResultEvents).toEqual([
      { toolId: 't1', event: expect.objectContaining({ content: 'out' }), status: 'success', error: undefined },
    ]);

    fs.writeFileSync(file, user('u1', 'hello') + toolResult('r1', 'unknown'));
    const full = await parseClaudeSession(file, 'p');
    expect(full.warnings).toEqual(['Line 2: tool_result for unknown tool_use_id: unknown']);
  });

  it('asks for a full parse when a cursor inside a turn has no turn id', async () => {
    const delta = await appendAfter(user('u1', 'hello'), assistantTool('a1', 't1'), { turnId: undefined });
    expect(delta?.requiresFullReparse).toBe(true);
    expect(delta?.fallbackReason).toBe('missing_turn_context');
  });

  it('drops a record whose uuid it saw before, with a warning in each parse', async () => {
    const delta = await appendAfter(user('u1', 'hello'), user('u1', 'hello again'));
    expect(delta?.messages).toEqual([]);
    expect(delta?.warnings).toEqual(['Line 2: duplicate UUID u1 skipped']);
    const full = await parseClaudeSession(file, 'p');
    expect(full.warnings).toEqual(['Line 2: Duplicate UUID u1 — skipping']);
  });
});

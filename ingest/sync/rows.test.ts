import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { TraceMessage, TraceToolCall } from '@/types/trace';
import {
  cachedStatement,
  coerceSqlText,
  messageParams,
  resultEventParams,
  subagentLinkParams,
  toolCallOrdinals,
  toolCallParams,
} from './rows';

describe('cachedStatement', () => {
  it('prepares a SQL text once per connection', () => {
    const a = new Database(':memory:');
    const b = new Database(':memory:');
    expect(cachedStatement(a, 'SELECT 1')).toBe(cachedStatement(a, 'SELECT 1'));
    expect(cachedStatement(a, 'SELECT 1')).not.toBe(cachedStatement(b, 'SELECT 1'));
    a.close();
    b.close();
  });
});

describe('coerceSqlText', () => {
  it('keeps strings, decodes buffers, writes other values as JSON', () => {
    expect(coerceSqlText('x')).toBe('x');
    expect(coerceSqlText(Buffer.from('hé'))).toBe('hé');
    expect(coerceSqlText({ a: 1 })).toBe('{"a":1}');
    expect(coerceSqlText(null)).toBe('');
    expect(coerceSqlText(undefined)).toBe('');
  });
});

describe('toolCallOrdinals', () => {
  it('collects the numeric message ordinals', () => {
    expect([...toolCallOrdinals([{ messageOrdinal: 3 }, { messageOrdinal: undefined }, { messageOrdinal: 3 }, { messageOrdinal: 0 }])])
      .toEqual([3, 0]);
  });
});

describe('messageParams', () => {
  const message = {
    id: '', ordinal: 4, role: 'user', content: 'hi', sourceMetadata: { sourceFile: 'f.jsonl', sourceLine: 9 },
  } as unknown as TraceMessage;

  it('falls back to <session id>:<ordinal> without a message id', () => {
    expect(messageParams('s1', message, true).slice(0, 2)).toEqual(['s1:4', 's1']);
  });

  it('maps every column', () => {
    expect(messageParams('s1', { ...message, id: 'm1', tokenUsage: { inputTokens: 1, outputTokens: 2 }, turnIndex: 0 }, false))
      .toEqual(['m1', 's1', 4, 'user', 'hi', null, '', 0, null, 0, 0, '{"inputTokens":1,"outputTokens":2}', 'f.jsonl', 9]);
  });
});

describe('toolCallParams, resultEventParams, subagentLinkParams', () => {
  it('map a tool call with its defaults', () => {
    const call = { id: 't1', name: 'Bash', inputJson: { command: 'ls' }, status: 'success', resultEvents: [] } as unknown as TraceToolCall;
    expect(toolCallParams('s1', call)).toEqual(['s1', 0, 't1', 'Bash', 'Other', '{"command":"ls"}', 'success', null, null]);
  });

  it('map a result event with its content hash', () => {
    const [rowId, at, content, partial, hash] = resultEventParams(7, { content: 'out', isPartial: true } as never);
    expect([rowId, at, content, partial]).toEqual([7, null, 'out', 1]);
    expect(typeof hash).toBe('string');
  });

  it('map a subagent link', () => {
    expect(subagentLinkParams('s1', { subagentSessionId: 'c1', subagentSource: 'claude-code', relationship: 'subagent' } as never))
      .toEqual(['s1', 'c1', 'claude-code', 'subagent', null]);
  });
});

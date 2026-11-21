/**
 * Real-shape parser regression tests
 *
 * Uses redacted real-shape fixtures from tests/fixtures/real-shape/ to guard
 * against envelope-vs-real-data regressions. Each test is structural (not
 * snapshot-based) so tests survive minor content changes while catching
 * parser breakage on real log shapes.
 *
 * Coverage targets (2026-05-08 investigation):
 *   - Claude tool_use + tool_result with matching tool_use_id
 *   - Claude thinking block interleaved with text
 *   - Claude isCompactSummary / compact boundary with truncatedUuids
 */

import { describe, it, expect } from 'vitest';
import path from 'path';
import { parseClaudeSession } from '@/ingest/providers/claude-code/parser';

const FIXTURE_DIR = path.join(process.cwd(), 'tests/fixtures/real-shape');

// ============================================================================
// Claude real-shape fixtures
// ============================================================================

describe('Claude parser — real-shape tool_use + tool_result', () => {
  const fixturePath = path.join(FIXTURE_DIR, 'claude/tool-result.jsonl');

  it('does not throw when parsing tool_use + tool_result fixture', async () => {
    await expect(parseClaudeSession(fixturePath, 'test')).resolves.toBeDefined();
  });

  it('extracts at least one tool_call activity for tool_use block', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    const toolCalls = result.activities.filter(a => a.type === 'tool_call');
    expect(toolCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('tool_use_id is preserved in tool_call id', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    const toolCalls = result.activities.filter(a => a.type === 'tool_call');
    // The fixture uses tool_use_id "toolu_rs01"
    expect(toolCalls.some(tc => tc.id === 'toolu_rs01')).toBe(true);
  });

  it('tool_result user message is parsed (role may be user or tool_result)', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    // tool_result lines come in as user-role messages in the raw JSONL
    const hasToolResultMsg = result.messages.some(
      m => m.role === 'user' || m.role === 'tool_result'
    );
    expect(hasToolResultMsg).toBe(true);
  });
});

describe('Claude parser — real-shape thinking block', () => {
  const fixturePath = path.join(FIXTURE_DIR, 'claude/thinking.jsonl');

  it('does not throw when parsing thinking block fixture', async () => {
    await expect(parseClaudeSession(fixturePath, 'test')).resolves.toBeDefined();
  });

  it('produces at least one assistant message from thinking+text block', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    const assistantMsgs = result.messages.filter(m => m.role === 'assistant');
    expect(assistantMsgs.length).toBeGreaterThanOrEqual(1);
  });

  it('does not produce unknown-type warnings for thinking blocks', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    const unknownWarnings = result.warnings.filter(w =>
      w.toLowerCase().includes('unknown') && w.toLowerCase().includes('thinking')
    );
    expect(unknownWarnings.length).toBe(0);
  });
});

describe('Claude parser — real-shape compact boundary (isCompactSummary)', () => {
  const fixturePath = path.join(FIXTURE_DIR, 'claude/compact.jsonl');

  it('does not throw when parsing compact boundary fixture', async () => {
    await expect(parseClaudeSession(fixturePath, 'test')).resolves.toBeDefined();
  });

  it('produces a system message for the compact event', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    const systemMsgs = result.messages.filter(m => m.role === 'system');
    expect(systemMsgs.length).toBeGreaterThanOrEqual(1);
  });

  it('sets isTruncated on session metrics when compact boundary exists', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    expect(result.session.metrics.isTruncated).toBe(true);
  });

  it('preserves messages before and after the compact boundary', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    // Fixture has: assistant, compact, user — 3 messages total
    expect(result.messages.length).toBeGreaterThanOrEqual(3);
  });

  it('compact system message content references truncatedUuids', async () => {
    const result = await parseClaudeSession(fixturePath, 'test');
    const systemMsgs = result.messages.filter(m => m.role === 'system');
    // The fixture compact boundary includes truncatedUuids: ["rs-msg-before-01"]
    expect(systemMsgs[0].content).toContain('rs-msg-before-01');
  });
});

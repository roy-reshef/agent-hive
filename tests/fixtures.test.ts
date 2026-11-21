/**
 * Golden-file tests for the Claude parser.
 *
 * WHAT: parses each fixture in fixtures/claude-code/ with the real parser and
 * compares the full ParseResult with its .golden.json.
 * WHY: any change in parser output shows up as a failing test. If the change
 * is intended, regenerate with `corepack pnpm tsx scripts/generate-golden.ts`
 * and review the golden diff.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseClaudeSession } from '@/ingest/providers/claude-code/parser';

const GOLDEN_DIR = 'fixtures/claude-code';
const GOLDEN_PROJECT = 'fixture-project';

describe('Claude Code golden fixtures', () => {
  it.each(['valid_session', 'tool_call_pending'])('%s.jsonl matches its golden file', async (name) => {
    const expected = JSON.parse(readFileSync(join(GOLDEN_DIR, `${name}.golden.json`), 'utf-8'));

    const result = await parseClaudeSession(join(GOLDEN_DIR, `${name}.jsonl`), GOLDEN_PROJECT);

    // JSON round trip: the golden file has no undefined fields.
    expect(JSON.parse(JSON.stringify(result))).toEqual(expected);
  });
});

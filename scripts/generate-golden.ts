/**
 * Regenerate the golden files in fixtures/claude-code/.
 *
 * WHAT: runs the real Claude parser (parseClaudeSession) on each fixture and
 * writes its full ParseResult next to the fixture as <name>.golden.json.
 * WHY: tests/fixtures.test.ts compares the parser output with these files, so
 * any parser change shows up as a golden diff to review.
 *
 * Run from the repo root (paths in the output are relative to it):
 *   corepack pnpm tsx scripts/generate-golden.ts
 */

import { writeFileSync } from 'fs';
import { join } from 'path';
import { parseClaudeSession } from '../ingest/providers/claude-code/parser';

/** Fixture names in fixtures/claude-code/, without extension. */
const GOLDEN_FIXTURES = ['valid_session', 'tool_call_pending'];
const GOLDEN_DIR = 'fixtures/claude-code';
const GOLDEN_PROJECT = 'fixture-project';

async function generateGoldenFiles(): Promise<void> {
  for (const name of GOLDEN_FIXTURES) {
    const result = await parseClaudeSession(join(GOLDEN_DIR, `${name}.jsonl`), GOLDEN_PROJECT);
    const goldenPath = join(GOLDEN_DIR, `${name}.golden.json`);
    writeFileSync(goldenPath, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Generated ${goldenPath}`);
  }
}

generateGoldenFiles().catch((err) => {
  console.error(err);
  process.exit(1);
});

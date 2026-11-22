/**
 * Provider contract tests
 *
 * WHAT: every provider in PROVIDERS runs the same checks on its fixture files:
 *   - read as it grows (cut after each line and inside lines), a file gives
 *     the same rows as when it is read in one go;
 *   - a file cut shorter gives the rows of the shorter file;
 *   - a file replaced by another file gives the rows of the new file.
 *
 * WHY: live sessions are read in steps, a reindex reads them in one go. When
 * the two differ, the dashboard shows other data for a live session than
 * after a restart. A new provider gets these checks by adding its fixtures to
 * CONTRACT_FIXTURES (the Record makes the compiler ask for them).
 */

import { afterAll, describe, expect, it, vi } from 'vitest';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { TraceSource } from '@/types/trace';

const root = mkdtempSync(join(tmpdir(), 'provider-contract-'));

vi.mock('../config', () => ({
  getConfig: () => ({ toolDirs: new Map([['claude-code', [root]]]), profiles: new Map() }),
}));

import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { syncPaths } from '../sync/index.js';
import { PROVIDERS } from './index.js';

const FIXTURE_DIR = join(__dirname, '../../tests/fixtures');

/** Fixture files per provider, relative to tests/fixtures. */
const CONTRACT_FIXTURES: Record<TraceSource, string[]> = {
  'claude-code': [
    'claude/contract-session.jsonl',
    'claude/basic-session.jsonl',
    'claude/compact-boundary.jsonl',
    'claude/dag-fork.jsonl',
    'claude/malformed.jsonl',
    'claude/streaming-dedup.jsonl',
    'claude/subagent.jsonl',
    'claude/tool-calls.jsonl',
    'claude/session-titles.jsonl',
    'claude/background-jobs.jsonl',
    'real-shape/claude/compact.jsonl',
    'real-shape/claude/thinking.jsonl',
    'real-shape/claude/tool-result.jsonl',
  ],
};

const sessionFile = join(root, '-work-app', 'contract-0001.jsonl');
let dbSeq = 0;

/** Open a new empty DB, run `work`, return the rows it left, close the DB. */
async function withFreshDb(work: () => Promise<void>): Promise<Record<string, unknown[]>> {
  rmSync(sessionFile, { force: true });
  mkdirSync(join(root, '-work-app'), { recursive: true });
  openDatabase({ path: join(root, `db-${++dbSeq}.db`) });
  initSchema();
  // Some fixtures name a parent session that is not in the DB. These checks
  // compare parser and writer output, so parent rows are not required.
  getDatabase().pragma('foreign_keys = OFF');
  try {
    await work();
    return dumpRows();
  } finally {
    closeDatabase();
  }
}

/**
 * Rows that the dashboard reads, without sync bookkeeping (sync times, file
 * hash and mtime) and without autoincrement ids.
 */
function dumpRows(): Record<string, unknown[]> {
  const db = getDatabase();
  const all = (sql: string) => db.prepare(sql).all();
  return {
    sessions: all(`SELECT id, source, project, name, user_named, recap, recap_at, started_at, ended_at, status, root_session_id,
      parent_session_id, relationship_type, message_count, user_message_count, total_output_tokens,
      total_input_tokens, total_cache_read_tokens, total_cache_write_tokens, total_reasoning_tokens,
      total_tokens, has_tool_calls, file_path, file_size, cwd, git_branch, source_session_id,
      parser_malformed_lines, is_truncated FROM sessions ORDER BY id`),
    messages: all('SELECT * FROM messages ORDER BY session_id, ordinal'),
    toolCalls: all(`SELECT session_id, message_ordinal, tool_id, name, category, input_json, status,
      error, duration_ms FROM tool_calls ORDER BY session_id, tool_id`),
    toolResults: all(`SELECT tc.tool_id, e.timestamp, e.content, e.is_partial FROM tool_result_events e
      JOIN tool_calls tc ON tc.id = e.tool_call_id ORDER BY tc.tool_id, e.timestamp, e.content`),
    subagentLinks: all(`SELECT session_id, subagent_session_id, relationship, message_ordinal
      FROM subagent_links ORDER BY 1, 2`),
    dailyTokens: all('SELECT * FROM session_token_daily ORDER BY session_id, usage_date'),
  };
}

/**
 * Byte offsets to cut a file at: in the middle of each line and after it.
 * The first sync of a file then also sees a line that is still being written.
 */
function growthCuts(content: Buffer): number[] {
  const cuts: number[] = [];
  let lineStart = 0;
  for (let i = 0; i < content.length; i++) {
    if (content[i] !== 10) continue;
    if (i - lineStart > 1) cuts.push(lineStart + Math.floor((i - lineStart) / 2));
    cuts.push(i + 1);
    lineStart = i + 1;
  }
  if (cuts[cuts.length - 1] !== content.length) cuts.push(content.length);
  return cuts;
}

async function syncInOneGo(source: TraceSource, content: Buffer) {
  return withFreshDb(async () => {
    writeFileSync(sessionFile, content);
    await syncPaths(source, [sessionFile]);
  });
}

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe.each(Object.keys(PROVIDERS) as TraceSource[])('provider contract: %s', (source) => {
  describe.each(CONTRACT_FIXTURES[source])('%s', (fixture) => {
    const content = readFileSync(join(FIXTURE_DIR, fixture));

    it('gives the same rows read as it grows as read in one go', async () => {
      const whole = await syncInOneGo(source, content);

      const grown = await withFreshDb(async () => {
        writeFileSync(sessionFile, '');
        let written = 0;
        for (const cut of growthCuts(content)) {
          appendFileSync(sessionFile, content.subarray(written, cut));
          written = cut;
          await syncPaths(source, [sessionFile]);
        }
      });

      expect(grown).toEqual(whole);
    });

    it('gives the rows of the shorter file after the file is cut shorter', async () => {
      const lines = content.toString('utf8').split('\n').filter(Boolean);
      const shorter = Buffer.from(lines.slice(0, Math.max(1, Math.floor(lines.length / 2))).join('\n') + '\n');
      const expected = await syncInOneGo(source, shorter);

      const actual = await withFreshDb(async () => {
        writeFileSync(sessionFile, content);
        await syncPaths(source, [sessionFile]);
        writeFileSync(sessionFile, shorter);
        await syncPaths(source, [sessionFile]);
      });

      expect(actual).toEqual(expected);
    });

    it('gives the rows of the new file after the file is replaced', async () => {
      const replacement = readFileSync(join(FIXTURE_DIR, CONTRACT_FIXTURES[source][0]));
      const expected = await syncInOneGo(source, replacement);

      const actual = await withFreshDb(async () => {
        writeFileSync(sessionFile, content);
        await syncPaths(source, [sessionFile]);
        // A new file under the same name (new inode), as an editor or a copy makes.
        writeFileSync(`${sessionFile}.tmp`, replacement);
        renameSync(`${sessionFile}.tmp`, sessionFile);
        await syncPaths(source, [sessionFile]);
      });

      expect(actual).toEqual(expected);
    });
  });
});

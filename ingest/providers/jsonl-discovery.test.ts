/**
 * Tests for discoverJsonlSources: it scans real temp directories, so the
 * results match what the ingest service sees on disk.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { discoverJsonlSources } from './jsonl-discovery';

let root: string;

/** Create an empty file, and its parent directories, under the temp root. */
function touch(relativePath: string): void {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, '');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jsonl-discovery-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('discoverJsonlSources', () => {
  it('returns one entry per directory with .jsonl files, including nested ones', async () => {
    touch('project-a/s1.jsonl');
    touch('project-a/s2.jsonl');
    touch('project-a/notes.md');
    touch('project-a/subagents/agent-1.jsonl');
    touch('project-b/readme.txt');

    const sources = await discoverJsonlSources('claude-code', [root]);

    expect(sources).toEqual([
      { type: 'claude-code', path: path.join(root, 'project-a'), sessionCount: 2 },
      { type: 'claude-code', path: path.join(root, 'project-a', 'subagents'), sessionCount: 1 },
    ]);
  });

  it('returns the root with sessionCount 0 when it has no session files', async () => {
    touch('project-a/readme.txt');

    const sources = await discoverJsonlSources('claude-code', [root]);

    expect(sources).toEqual([{ type: 'claude-code', path: root, sessionCount: 0 }]);
  });

  it('returns an error entry for a missing root instead of throwing', async () => {
    const missing = path.join(root, 'missing');

    const sources = await discoverJsonlSources('claude-code', [missing]);

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ type: 'claude-code', path: missing, sessionCount: 0 });
    expect(sources[0].error).toBeTruthy();
  });

  it('concatenates the results of all roots in order', async () => {
    touch('one/a.jsonl');
    touch('two/b.jsonl');

    const sources = await discoverJsonlSources('claude-code', [
      path.join(root, 'two'),
      path.join(root, 'one'),
    ]);

    expect(sources.map((s) => s.path)).toEqual([path.join(root, 'two'), path.join(root, 'one')]);
  });
});

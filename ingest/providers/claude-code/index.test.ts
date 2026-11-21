/**
 * Tests for the Claude Code provider.
 *
 * WHY real temp dirs: claudeProjectFromPath probes the disk to decode a
 * project dir name, so each test creates the directories it must find.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeCodeProvider, claudeProjectFromPath } from './index';

let tmp: string;
let root: string;

/** Claude Code's dir name for a cwd: every path separator becomes '-'. */
function encodeCwd(cwd: string): string {
  return cwd.split(path.sep).join('-');
}

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-provider-')));
  // A non-default root, like a CLAUDE_PROFILES dir outside ~/.claude.
  root = path.join(tmp, 'mounted-projects');
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('claudeProjectFromPath', () => {
  it('decodes the project dir under a configured root, keeping hyphens inside names', () => {
    const cwd = path.join(tmp, 'work', 'my-app');
    fs.mkdirSync(cwd, { recursive: true });
    const sessionFile = path.join(root, encodeCwd(cwd), 's1.jsonl');

    expect(claudeProjectFromPath(sessionFile, [root])).toBe(cwd);
  });

  it('uses the top project dir for files in nested subagent dirs', () => {
    const cwd = path.join(tmp, 'work', 'svc');
    fs.mkdirSync(cwd, { recursive: true });
    const subagentFile = path.join(root, encodeCwd(cwd), 'session-1', 'subagents', 'agent-1.jsonl');

    expect(claudeProjectFromPath(subagentFile, [root])).toBe(cwd);
  });

  it('picks the root that holds the file when several are configured', () => {
    const cwd = path.join(tmp, 'work', 'two');
    fs.mkdirSync(cwd, { recursive: true });
    const otherRoot = path.join(tmp, 'other-root');
    const sessionFile = path.join(root, encodeCwd(cwd), 's1.jsonl');

    expect(claudeProjectFromPath(sessionFile, [otherRoot, root])).toBe(cwd);
  });

  it('returns the exact encoded dir name when the cwd does not exist on this machine', () => {
    const hostOnly = encodeCwd(path.join(tmp, 'host-only', 'my-app'));
    const sessionFile = path.join(root, hostOnly, 's1.jsonl');

    expect(claudeProjectFromPath(sessionFile, [root])).toBe(hostOnly);
  });

  it("returns 'default' for files outside every root or directly in a root", () => {
    expect(claudeProjectFromPath(path.join(tmp, 'elsewhere', 'p', 's1.jsonl'), [root])).toBe('default');
    expect(claudeProjectFromPath(path.join(root, 's1.jsonl'), [root])).toBe('default');
  });
});

describe('claudeCodeProvider', () => {
  it('is registered under the claude-code id with the CLAUDE_PROFILES override', () => {
    expect(claudeCodeProvider.id).toBe('claude-code');
    expect(claudeCodeProvider.dirs).toEqual({
      defaultDirs: ['.claude/projects'],
      profiles: { envVar: 'CLAUDE_PROFILES', subdir: 'projects' },
    });
  });

  it('treats only .jsonl files as session files', () => {
    expect(claudeCodeProvider.isSessionFile('abc.jsonl')).toBe(true);
    expect(claudeCodeProvider.isSessionFile('abc.json')).toBe(false);
    expect(claudeCodeProvider.isSessionFile('notes.md')).toBe(false);
  });

  it('discovers session dirs under the given roots and stamps them claude-code', async () => {
    const root = path.join(tmp, 'projects');
    fs.mkdirSync(path.join(root, '-a-project'), { recursive: true });
    fs.writeFileSync(path.join(root, '-a-project', 's1.jsonl'), '');

    const sources = await claudeCodeProvider.discover([root]);

    expect(sources).toEqual([
      { type: 'claude-code', path: path.join(root, '-a-project'), sessionCount: 1 },
    ]);
  });
});

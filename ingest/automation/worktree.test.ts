/**
 * Worktree tests, on a real git repository in a temp folder
 *
 * WHY: each work item must get its own folder and branch from the main
 * branch, a second run must use the same worktree again, and a folder that is
 * not a worktree must never be used.
 */

import { execFileSync } from 'child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureWorktree, itemBranch, itemFolder, itemSlug } from './worktree.js';

const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agenthive-worktree-')));
const repo = path.join(dir, 'repo');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

beforeAll(() => {
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  writeFileSync(path.join(repo, 'a.txt'), 'a');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'first');
  git(repo, 'checkout', '-q', '-b', 'my-work');
  writeFileSync(path.join(repo, 'b.txt'), 'b');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'work in progress');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('itemSlug, itemBranch and itemFolder', () => {
  it('keeps safe characters, and changes the others to one "-"', () => {
    expect(itemSlug('RES-200')).toBe('RES-200');
    expect(itemSlug(' PROJ 12: fix / it ')).toBe('PROJ-12-fix-it');
    expect(itemSlug('..a..b..')).toBe('a.b');
    expect(itemSlug('///')).toBe('item');
  });

  it('puts the slug in the pattern and the folder', () => {
    expect(itemBranch('factory/{item}', 'RES 200')).toBe('factory/RES-200');
    expect(itemFolder('~/.agenthive/worktrees', 'personal', 'RES-200', '/home/u')).toBe('/home/u/.agenthive/worktrees/personal/RES-200');
    expect(itemFolder('/w', 'personal', 'a/b', '/home/u')).toBe('/w/personal/a-b');
  });
});

describe('ensureWorktree', () => {
  it('makes a worktree on a new branch from the main branch, not from the checkout', async () => {
    const folder = path.join(dir, 'wt', 'personal', 'RES-1');
    expect(await ensureWorktree(repo, folder, 'factory/RES-1')).toEqual({ created: true });
    expect(git(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('factory/RES-1');
    expect(git(folder, 'log', '--format=%s')).toBe('first');
  });

  it('uses a worktree again when it is there', async () => {
    const folder = path.join(dir, 'wt', 'personal', 'RES-1');
    expect(await ensureWorktree(repo, folder, 'factory/RES-1')).toEqual({ created: false });
  });

  it('makes a worktree for a branch that is there already', async () => {
    git(repo, 'branch', 'factory/RES-2', 'main');
    const folder = path.join(dir, 'wt', 'personal', 'RES-2');
    expect(await ensureWorktree(repo, folder, 'factory/RES-2')).toEqual({ created: true });
    expect(git(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('factory/RES-2');
  });

  it('refuses a folder that is there and is not a worktree, and a folder that is not a repository', async () => {
    const folder = path.join(dir, 'plain');
    mkdirSync(folder);
    await expect(ensureWorktree(repo, folder, 'factory/RES-3')).rejects.toThrow('is not a worktree');
    await expect(ensureWorktree(folder, path.join(dir, 'wt', 'x'), 'factory/x')).rejects.toThrow('Not a git repository');
  });
});

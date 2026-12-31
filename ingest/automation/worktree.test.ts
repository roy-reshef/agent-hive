/**
 * Worktree tests, on a real git repository in a temp folder
 *
 * WHY: each repository of a work item must get its own worktree and branch
 * from the fresh main branch, a second run must use the same worktree again,
 * and a folder that is not a worktree must never be used. The planner must
 * get the repositories of the work folder, a clone must land in it, and the
 * worktree must get the instruction files that git ignores.
 */

import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  cloneRepo, copyLocalInstructions, ensureWorktree, fetchOrigin, fullPath, initRepo, itemBranch, itemFolder, itemSlug, reposBelow, workRepos,
} from './worktree.js';

const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agenthive-worktree-')));
const repo = path.join(dir, 'repo');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

beforeAll(() => {
  // initRepo commits in a new folder, so git needs a name with no config there.
  Object.assign(process.env, { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' });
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
    expect(itemFolder('{work}/.agenthive-worktrees', '/w/work', 'RES-200', '/home/u')).toBe('/w/work/.agenthive-worktrees/RES-200');
    expect(itemFolder('~/.agenthive/worktrees', '/w/work', 'RES-200', '/home/u')).toBe('/home/u/.agenthive/worktrees/RES-200');
    expect(itemFolder('/w', '/w/work', 'a/b', '/home/u')).toBe('/w/a-b');
    expect(fullPath('~/work', '/home/u')).toBe('/home/u/work');
    expect(fullPath('/w/work', '/home/u')).toBe('/w/work');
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

describe('reposBelow and workRepos', () => {
  it('lists the repositories at most two levels below a folder, without hidden folders and node_modules', () => {
    const work = path.join(dir, 'work');
    for (const each of ['b-app/.git', 'group/a-lib/.git', 'group/deep/x/.git', '.hidden/r/.git', 'node_modules/m/.git', 'notes']) {
      mkdirSync(path.join(work, each), { recursive: true });
    }
    expect(reposBelow(work)).toEqual([path.join(work, 'b-app'), path.join(work, 'group', 'a-lib')]);
    expect(reposBelow(path.join(dir, 'none'))).toEqual([]);
  });

  it('gives each repository of the work folder as a path in it, with its origin URL', async () => {
    const work = path.join(dir, 'work2');
    await cloneRepo(repo, path.join(work, 'team', 'app'));
    await initRepo(path.join(work, 'tools'));
    expect(await workRepos(work)).toEqual([{ path: 'team/app', remote: repo }, { path: 'tools', remote: '' }]);
  });
});

describe('cloneRepo and fetchOrigin', () => {
  it('starts the branch of an item from the newest main branch of origin, not from an old local main', async () => {
    const clone = path.join(dir, 'clones', 'app');
    git(repo, 'checkout', '-q', 'main');
    await cloneRepo(repo, clone);
    writeFileSync(path.join(repo, 'c.txt'), 'c');
    git(repo, 'add', 'c.txt');
    git(repo, 'commit', '-q', '-m', 'newer');
    git(repo, 'checkout', '-q', 'my-work');
    expect(await fetchOrigin(clone)).toBe(true);
    const folder = path.join(dir, 'wt', 'clone-item', 'app');
    expect(await ensureWorktree(clone, folder, 'factory/C-1')).toEqual({ created: true });
    expect(git(folder, 'log', '--format=%s', '-1')).toBe('newer');
    expect(git(clone, 'log', '--format=%s', '-1', 'main')).not.toBe('newer');
  });

  it('skips the fetch with no origin, and says why a clone failed', async () => {
    expect(await fetchOrigin(repo)).toBe(false);
    await expect(cloneRepo(path.join(dir, 'no-such-repo'), path.join(dir, 'clones', 'none'))).rejects.toThrow();
  });
});

describe('initRepo', () => {
  it('makes the folder and a repository with a first commit, so a worktree can start from it', async () => {
    const fresh = path.join(dir, 'new', 'fresh');
    await initRepo(fresh);
    expect(git(fresh, 'log', '--format=%s')).toBe('First commit');
    expect(await ensureWorktree(fresh, path.join(dir, 'fresh-wt'), 'factory/new')).toEqual({ created: true });
  });
});

describe('copyLocalInstructions', () => {
  it('copies only the instruction files that git ignores, and keeps what the worktree has', async () => {
    writeFileSync(path.join(repo, '.gitignore'), 'CLAUDE.local.md\n.claude/\n');
    mkdirSync(path.join(repo, '.claude', 'rules'), { recursive: true });
    writeFileSync(path.join(repo, 'CLAUDE.local.md'), 'local');
    writeFileSync(path.join(repo, '.claude', 'rules', 'style.md'), 'rule');
    writeFileSync(path.join(repo, 'AGENTS.md'), 'not committed, not ignored');
    const worktree = path.join(dir, 'wt', 'personal', 'RES-1');
    expect(await copyLocalInstructions(repo, worktree)).toEqual(['CLAUDE.local.md', path.join('.claude', 'rules', 'style.md')]);
    expect(readFileSync(path.join(worktree, '.claude', 'rules', 'style.md'), 'utf8')).toBe('rule');
    expect(existsSync(path.join(worktree, 'AGENTS.md'))).toBe(false);
    expect(await copyLocalInstructions(repo, worktree)).toEqual([]);
  });
});

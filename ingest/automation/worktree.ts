/**
 * Git worktrees of the software factory: one folder and one branch for each work item.
 *
 * WHAT: what a picked folder is (a repository, a folder above repositories,
 * or neither), a new repository for a new project, the branch name from the
 * pattern, the folder under the worktree root, the worktree itself (made
 * from the main branch of the repository, or used again when it is there),
 * and the instruction files that git ignores, copied into it.
 * WHY one worktree for each item: agents that code in one folder at the same
 * time overwrite each other's changes, and your own checkout stays as it is.
 * WHY the main branch, not the branch of your checkout: your work in progress
 * must not go into an item.
 *
 * @module ingest/automation/worktree
 */

import { execFile } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, type Dirent } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type { FactoryFolder } from '../../types/automation.js';

const execFileAsync = promisify(execFile);

/** At the start of the worktree folder setting: the folder that holds the repository. */
export const WORKTREE_PARENT = '{parent}';

/** How far below a picked folder the dialog looks for repositories. */
const REPO_SEARCH_DEPTH = 2;

/** Most repositories that the dialog lists. */
const REPO_LIST_MAX = 50;

/** The instruction files of claude at the top of a repository; .claude/rules/*.md come too. */
const INSTRUCTION_FILES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', path.join('.claude', 'CLAUDE.md')];

/**
 * Run git in a repository; resolves its stdout, throws on a non-zero exit.
 *
 * @param repo - The repository folder
 * @param args - The git arguments
 */
async function git(repo: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', repo, ...args], { encoding: 'utf8' });
  return stdout.trim();
}

/**
 * An item id as a safe part of a branch name and of a folder name.
 *
 * WHAT: letters, digits, ".", "_" and "-"; any other run of characters
 * becomes one "-". No "-" or "." at the ends, at most 80 characters.
 *
 * @param itemId - The id from the work agent, such as RES-200
 */
export function itemSlug(itemId: string): string {
  const slug = itemId.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/\.{2,}/g, '.').slice(0, 80).replace(/^[-.]+|[-.]+$/g, '');
  return slug || 'item';
}

/**
 * The branch of an item.
 *
 * @param pattern - The branch name setting; it holds {item}
 * @param itemId  - The item id
 */
export function itemBranch(pattern: string, itemId: string): string {
  return pattern.split('{item}').join(itemSlug(itemId));
}

/**
 * The worktree folder of an item: <root>/<item>.
 *
 * WHAT: {parent} at the start of the root is the folder that holds the
 * repository, and ~/ is the home folder.
 * WHY {parent}: a worktree there has the same folders above it as the
 * repository, so claude loads the CLAUDE.md files of those folders, as in
 * your own sessions.
 *
 * @param root   - The worktree folder setting; it starts with /, ~/ or {parent}/
 * @param repo   - The repository folder
 * @param itemId - The item id
 * @param home   - The home folder (tests pass their own)
 */
export function itemFolder(root: string, repo: string, itemId: string, home: string = os.homedir()): string {
  const base = root.startsWith(WORKTREE_PARENT) ? path.dirname(repo) + root.slice(WORKTREE_PARENT.length)
    : root.startsWith('~/') ? path.join(home, root.slice(2)) : root;
  return path.join(base, itemSlug(itemId));
}

/**
 * The git repositories in the folders below a folder, at most two levels
 * down, in name order.
 *
 * WHY not deeper, and no hidden folders or node_modules: a work folder holds
 * its repositories near the top, and a deep walk of a big folder is slow.
 *
 * @param folder - The folder
 * @param depth  - How many levels to look down
 */
export function reposBelow(folder: string, depth: number = REPO_SEARCH_DEPTH): string[] {
  if (depth === 0) return [];
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const dir = path.join(folder, entry.name);
      return existsSync(path.join(dir, '.git')) ? [dir] : reposBelow(dir, depth - 1);
    })
    .slice(0, REPO_LIST_MAX);
}

/**
 * What a picked folder is for a work item: in a repository (its top folder),
 * above repositories (the repositories), or neither.
 *
 * @param folder - The folder you picked
 */
export async function folderKind(folder: string): Promise<FactoryFolder> {
  const top = await git(folder, ['rev-parse', '--show-toplevel']).catch(() => '');
  if (top) return { kind: 'repo', repo: top };
  const repos = reposBelow(folder);
  return repos.length > 0 ? { kind: 'parent', repos } : { kind: 'plain' };
}

/**
 * Make a folder a git repository, with an empty first commit.
 *
 * WHY the commit: a worktree needs a branch with a commit to start from.
 *
 * @param folder - The folder of a new project
 * @throws When git fails, for example when it has no user name and email
 */
export async function initRepo(folder: string): Promise<void> {
  await git(folder, ['init', '-q']);
  await git(folder, ['commit', '-q', '--allow-empty', '-m', 'First commit']);
}

/**
 * Copy the instruction files that git ignores from the checkout of a
 * repository into a worktree of it.
 *
 * WHAT: CLAUDE.md, CLAUDE.local.md, AGENTS.md, .claude/CLAUDE.md and
 * .claude/rules/*.md at the top of the repository, when git ignores them and
 * the worktree does not have them.
 * WHY: a worktree holds only committed files, so claude in it would not get them.
 * WHY only files that git ignores: a copy that git does not ignore could go
 * into a commit of the item, and git has no ignore list for one worktree.
 *
 * @param repo     - The repository folder
 * @param worktree - The worktree folder
 * @returns The copied paths, relative to the repository
 */
export async function copyLocalInstructions(repo: string, worktree: string): Promise<string[]> {
  const rulesDir = path.join(repo, '.claude', 'rules');
  const rules = existsSync(rulesDir)
    ? readdirSync(rulesDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => path.join('.claude', 'rules', entry.name))
    : [];
  const copied: string[] = [];
  for (const file of [...INSTRUCTION_FILES, ...rules]) {
    if (!existsSync(path.join(repo, file)) || existsSync(path.join(worktree, file))) continue;
    const ignored = await git(repo, ['check-ignore', '-q', '--', file]).then(() => true, () => false);
    if (!ignored) continue;
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true });
    copyFileSync(path.join(repo, file), path.join(worktree, file));
    copied.push(file);
  }
  return copied;
}

/**
 * The main branch of a repository: the local branch that origin/HEAD names,
 * else a local main or master, else the branch of the checkout.
 *
 * WHY main and master before the checkout: a repository with no remote has
 * no origin/HEAD, and the checkout can hold your work in progress.
 *
 * @param repo - The repository folder
 */
async function mainBranch(repo: string): Promise<string> {
  const remote = await git(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '');
  const names = [remote.replace(/^origin\//, ''), 'main', 'master'].filter(Boolean);
  for (const name of names) {
    if (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).catch(() => '')) return name;
  }
  return 'HEAD';
}

/**
 * The worktree of an item: make it, or use it again.
 *
 * WHAT: a worktree that is there already is used as it is. A branch that is
 * there already gets a new worktree. Else a new branch starts from the main
 * branch.
 *
 * @param repo   - The repository folder
 * @param folder - The worktree folder (itemFolder)
 * @param branch - The branch (itemBranch)
 * @returns created: false when the worktree was there already
 * @throws When the repository is not a git repository, or the folder is there and is not its worktree
 */
export async function ensureWorktree(repo: string, folder: string, branch: string): Promise<{ created: boolean }> {
  const top = await git(repo, ['rev-parse', '--show-toplevel']).catch(() => '');
  if (!top) throw new Error(`Not a git repository: ${repo}`);
  const listed = await git(top, ['worktree', 'list', '--porcelain']);
  const target = path.resolve(folder);
  if (listed.split('\n').some((line) => line === `worktree ${target}`)) return { created: false };
  if (existsSync(target)) throw new Error(`The folder is there, and it is not a worktree of ${top}: ${target}`);
  const hasBranch = await git(top, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).catch(() => '');
  if (hasBranch) await git(top, ['worktree', 'add', target, branch]);
  else await git(top, ['worktree', 'add', '-b', branch, target, await mainBranch(top)]);
  return { created: true };
}

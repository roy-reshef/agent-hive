/**
 * Git worktrees of the software factory: one folder and one branch for each work item.
 *
 * WHAT: the branch name from the pattern, the folder under the worktree root,
 * and the worktree itself: made from the main branch of the repository, or
 * used again when it is there.
 * WHY one worktree for each item: agents that code in one folder at the same
 * time overwrite each other's changes, and your own checkout stays as it is.
 * WHY the main branch, not the branch of your checkout: your work in progress
 * must not go into an item.
 *
 * @module ingest/automation/worktree
 */

import { execFile } from 'child_process';
import { existsSync } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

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
 * The worktree folder of an item: <root>/<profile>/<item>.
 *
 * @param root    - The worktree folder setting; it starts with / or ~/
 * @param profile - The profile name
 * @param itemId  - The item id
 * @param home    - The home folder (tests pass their own)
 */
export function itemFolder(root: string, profile: string, itemId: string, home: string = os.homedir()): string {
  const base = root.startsWith('~/') ? path.join(home, root.slice(2)) : root;
  return path.join(base, itemSlug(profile), itemSlug(itemId));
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

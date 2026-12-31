/**
 * Git worktrees of the software factory: one folder and one branch for each work item.
 *
 * WHAT: the repositories of the work folder of a profile, a clone or a new
 * repository there when a plan needs one, the branch name from the pattern,
 * the folder of an item under the worktree root, the worktree of each
 * repository of the plan in it (made from the fresh main branch, or used
 * again when it is there), and the instruction files that git ignores,
 * copied into each worktree.
 * WHY one worktree for each repository of an item: agents that code in one
 * folder at the same time overwrite each other's changes, and your own
 * checkout stays as it is.
 * WHY the main branch of origin, not the branch of your checkout: your work
 * in progress must not go into an item, and a clone from earlier work can be
 * behind.
 *
 * @module ingest/automation/worktree
 */

import { execFile } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, type Dirent } from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

/** At the start of the worktree folder setting: the work folder of the profile. */
export const WORK_FOLDER = '{work}';

/** How far below the work folder AgentHive looks for repositories. */
const REPO_SEARCH_DEPTH = 2;

/** Most repositories that AgentHive lists for the planner. */
const REPO_LIST_MAX = 50;

/** Longest fetch, and longest clone. */
const FETCH_TIMEOUT_MS = 120_000;
const CLONE_TIMEOUT_MS = 600_000;

/**
 * The environment of a git command that uses the network.
 * WHY: no git or ssh prompt can wait for an answer in ingest, so a missing
 * login fails at once with a reason.
 */
function networkEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes' };
}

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
 * A folder setting as a full path: ~/ at its start is the home folder.
 *
 * @param folder - The setting, such as ~/work
 * @param home   - The home folder (tests pass their own)
 */
export function fullPath(folder: string, home: string = os.homedir()): string {
  return folder.startsWith('~/') ? path.join(home, folder.slice(2)) : folder;
}

/**
 * The folder of an item: <root>/<item>. It holds the plan and the worktree of
 * each repository of the plan.
 *
 * WHAT: {work} at the start of the root is the work folder, and ~/ is the
 * home folder.
 * WHY in the work folder by default: the item then has the same folders above
 * it as your repositories, so claude loads the CLAUDE.md files of those
 * folders, as in your own sessions.
 *
 * @param root       - The worktree folder setting; it starts with /, ~/ or {work}/
 * @param workFolder - The work folder of the profile, a full path
 * @param itemId     - The item id
 * @param home       - The home folder (tests pass their own)
 */
export function itemFolder(root: string, workFolder: string, itemId: string, home: string = os.homedir()): string {
  const base = root.startsWith(WORK_FOLDER) ? workFolder + root.slice(WORK_FOLDER.length) : fullPath(root, home);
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

/** A repository of the work folder, as the loop agent reads it. */
export interface WorkRepo {
  /** Its path in the work folder, such as app or team/app */
  path: string;
  /** The URL of its origin; '' when it has none */
  remote: string;
}

/**
 * The repositories of the work folder, with their origin URLs.
 *
 * @param workFolder - The work folder, a full path
 */
export async function workRepos(workFolder: string): Promise<WorkRepo[]> {
  return Promise.all(reposBelow(workFolder).map(async (repo) => ({
    path: path.relative(workFolder, repo),
    remote: await git(repo, ['remote', 'get-url', 'origin']).catch(() => ''),
  })));
}

/**
 * Get the newest commits of origin, when the repository has one.
 *
 * WHY no error: with no network the worktree starts from the commits that are
 * there, as before.
 *
 * @param repo - The repository folder
 * @returns True when the fetch ran
 */
export async function fetchOrigin(repo: string): Promise<boolean> {
  if (!(await git(repo, ['remote', 'get-url', 'origin']).catch(() => ''))) return false;
  return execFileAsync('git', ['-C', repo, 'fetch', '--quiet', 'origin'], { timeout: FETCH_TIMEOUT_MS, env: networkEnv() })
    .then(() => true, () => false);
}

/**
 * Clone a repository into the work folder.
 *
 * WHY "--" before the URL: a URL that starts with "-" cannot be read as a git option.
 *
 * @param url    - The clone URL (checked in plan-repos.ts)
 * @param target - The new folder in the work folder
 * @throws When git fails, for example with no login for the URL
 */
export async function cloneRepo(url: string, target: string): Promise<void> {
  mkdirSync(path.dirname(target), { recursive: true });
  await execFileAsync('git', ['clone', '--quiet', '--', url, target], { timeout: CLONE_TIMEOUT_MS, env: networkEnv() });
}

/**
 * Make a folder a git repository, with an empty first commit.
 *
 * WHY the commit: a worktree needs a branch with a commit to start from.
 *
 * @param folder - The new repository in the work folder; made when it is not there
 * @throws When git fails, for example when it has no user name and email
 */
export async function initRepo(folder: string): Promise<void> {
  mkdirSync(folder, { recursive: true });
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
 * Where the branch of a new item starts: the main branch of origin (such as
 * origin/main), else a local main or master, else the branch of the checkout.
 *
 * WHY origin first: after fetchOrigin it has the newest commits, and a local
 * main of an old clone can be behind.
 * WHY main and master before the checkout: a repository with no remote has
 * no origin/HEAD, and the checkout can hold your work in progress.
 *
 * @param repo - The repository folder
 */
async function startPoint(repo: string): Promise<string> {
  const remote = await git(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '');
  if (remote) return remote;
  for (const name of ['main', 'master']) {
    if (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).catch(() => '')) return name;
  }
  return 'HEAD';
}

/**
 * The worktree of an item: make it, or use it again.
 *
 * WHAT: a worktree that is there already is used as it is. A branch that is
 * there already gets a new worktree. Else a new branch starts from the main
 * branch (startPoint), and does not track it.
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
  else await git(top, ['worktree', 'add', '--no-track', '-b', branch, target, await startPoint(top)]);
  return { created: true };
}

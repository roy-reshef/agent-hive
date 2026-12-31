/**
 * Factory items storage.
 *
 * WHAT: one row for each work item whose loop agent AgentHive started: its
 * work folder, item folder, branch and tmux session, the plan approval and
 * how many times the coder started (table factory_items). And one row for
 * each repository of its plan, with its worktree once AgentHive made it, or
 * the reason it could not (table factory_item_repos).
 * WHY in the DB: the gate of the item reads the approval, the worktrees and
 * the coder runs on each call, and only a request with the control token
 * changes the approval, so the loop agent cannot approve its own plan by
 * writing a file.
 *
 * @module ingest/db/factory-items
 */

import type Database from 'better-sqlite3';
import type { PlanRepo } from '../automation/plan-repos.js';
import type { FactoryItemView, FactoryPlanState } from '../../types/automation.js';

/** One work item. */
export interface FactoryItem {
  id: string;
  profile: string;
  key: string;
  title: string;
  link: string;
  /** The work folder of the profile when the item started */
  workFolder: string;
  /** The item folder: the plan file and a worktree for each repository */
  folder: string;
  /** The branch of the item in each of its repositories */
  branch: string;
  tmuxSession: string;
  createdAt: string;
  planApprovedAt: string | null;
  coderRuns: number;
}

/** One repository of the plan of an item. */
export interface ItemRepo extends PlanRepo {
  /** Its worktree, once made */
  worktree: string | null;
  /** Why AgentHive could not make it */
  error: string | null;
}

// WHY repo AS workFolder: the column of the first version kept its name, so
// the table stays as it is on a rebuild.
const COLUMNS = `id, profile, item_key AS key, title, link, repo AS workFolder, folder, branch, tmux_session AS tmuxSession,
  created_at AS createdAt, plan_approved_at AS planApprovedAt, coder_runs AS coderRuns`;

/**
 * Store a new item.
 *
 * @param database - Open DB connection
 * @param item     - The item
 */
export function insertFactoryItem(database: Database.Database, item: FactoryItem): void {
  database.prepare(
    `INSERT INTO factory_items (id, profile, item_key, title, link, repo, folder, branch, tmux_session, created_at, plan_approved_at, coder_runs)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(item.id, item.profile, item.key, item.title, item.link, item.workFolder, item.folder, item.branch, item.tmuxSession,
    item.createdAt, item.planApprovedAt, item.coderRuns);
}

/**
 * Delete an item and its repositories, such as an item whose loop agent did not start.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function deleteFactoryItem(database: Database.Database, id: string): void {
  database.prepare('DELETE FROM factory_item_repos WHERE item_id = ?').run(id);
  database.prepare('DELETE FROM factory_items WHERE id = ?').run(id);
}

/**
 * One item, or undefined.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function getFactoryItem(database: Database.Database, id: string): FactoryItem | undefined {
  return database.prepare(`SELECT ${COLUMNS} FROM factory_items WHERE id = ?`).get(id) as FactoryItem | undefined;
}

/**
 * The items whose loop agent runs, or ran, in these tmux sessions.
 *
 * @param database - Open DB connection
 * @param names    - tmux session names
 */
export function factoryItemsOfTmux(database: Database.Database, names: readonly string[]): FactoryItem[] {
  if (names.length === 0) return [];
  return database
    .prepare(`SELECT ${COLUMNS} FROM factory_items WHERE tmux_session IN (${names.map(() => '?').join(', ')})`)
    .all(...names) as FactoryItem[];
}

/**
 * Approve the plan of an item. A second approval keeps the first time.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param now      - Time of the approval (tests pass a fixed one)
 */
export function approveFactoryPlan(database: Database.Database, id: string, now: Date = new Date()): void {
  database.prepare('UPDATE factory_items SET plan_approved_at = COALESCE(plan_approved_at, ?) WHERE id = ?').run(now.toISOString(), id);
}

/**
 * Count one start of the coder of an item.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function countCoderRun(database: Database.Database, id: string): void {
  database.prepare('UPDATE factory_items SET coder_runs = coder_runs + 1 WHERE id = ?').run(id);
}

/**
 * Store the repositories of the plan of an item, in place of the ones it had.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param repos    - The repositories of its plan, in order
 */
export function setPlanRepos(database: Database.Database, id: string, repos: readonly PlanRepo[]): void {
  const insert = database.prepare('INSERT INTO factory_item_repos (item_id, path, kind, url) VALUES (?, ?, ?, ?)');
  database.transaction(() => {
    database.prepare('DELETE FROM factory_item_repos WHERE item_id = ?').run(id);
    for (const repo of repos) insert.run(id, repo.path, repo.kind, repo.url);
  })();
}

/**
 * The repositories of the plan of an item, in the order of the plan.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function planReposOf(database: Database.Database, id: string): ItemRepo[] {
  return database
    .prepare('SELECT path, kind, url, worktree, error FROM factory_item_repos WHERE item_id = ? ORDER BY rowid')
    .all(id) as ItemRepo[];
}

/**
 * Store the worktree of a repository of an item, or why it could not be made.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param repoPath - The repository in the work folder
 * @param result   - Its worktree, or the reason
 */
export function setRepoResult(database: Database.Database, id: string, repoPath: string, result: { worktree: string } | { error: string }): void {
  database.prepare('UPDATE factory_item_repos SET worktree = ?, error = ? WHERE item_id = ? AND path = ?')
    .run('worktree' in result ? result.worktree : null, 'error' in result ? result.error : null, id, repoPath);
}

/**
 * Forget why the worktrees of an item could not be made, before a new try.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function clearRepoErrors(database: Database.Database, id: string): void {
  database.prepare('UPDATE factory_item_repos SET error = NULL WHERE item_id = ?').run(id);
}

/**
 * Where the plan of an item is: none yet, open (it waits for you),
 * preparing (AgentHive makes the worktrees), ready, or error.
 *
 * @param item  - The item
 * @param repos - The repositories of its plan
 */
export function planState(item: Pick<FactoryItem, 'planApprovedAt'>, repos: readonly ItemRepo[]): FactoryPlanState {
  if (repos.length === 0) return 'none';
  if (!item.planApprovedAt) return 'open';
  if (repos.some((repo) => repo.error)) return 'error';
  return repos.every((repo) => repo.worktree) ? 'ready' : 'preparing';
}

/**
 * An item as the left bar and the session page show it.
 *
 * @param item  - The item
 * @param repos - The repositories of its plan
 */
export function factoryItemView(item: FactoryItem, repos: readonly ItemRepo[]): FactoryItemView {
  return {
    id: item.id,
    key: item.key,
    title: item.title,
    plan: planState(item, repos),
    repos: repos.map((repo) => ({ path: repo.path, kind: repo.kind, ready: repo.worktree !== null, ...(repo.error && { error: repo.error }) })),
  };
}

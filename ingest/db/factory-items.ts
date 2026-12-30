/**
 * Factory items storage.
 *
 * WHAT: one row for each work item whose loop agent AgentHive started: where
 * it works (repository, worktree, branch, tmux session), the plan approval
 * and how many times the coder started (table factory_items).
 * WHY in the DB: the gate of the item reads the approval and the coder runs
 * on each call, and only a request with the control token changes the
 * approval, so the loop agent cannot approve its own plan by writing a file.
 *
 * @module ingest/db/factory-items
 */

import type Database from 'better-sqlite3';
import type { FactoryItemView } from '../../types/automation.js';

/** One work item. */
export interface FactoryItem {
  id: string;
  profile: string;
  key: string;
  title: string;
  link: string;
  repo: string;
  folder: string;
  branch: string;
  tmuxSession: string;
  createdAt: string;
  planApprovedAt: string | null;
  coderRuns: number;
}

const COLUMNS = `id, profile, item_key AS key, title, link, repo, folder, branch, tmux_session AS tmuxSession,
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
  ).run(item.id, item.profile, item.key, item.title, item.link, item.repo, item.folder, item.branch, item.tmuxSession,
    item.createdAt, item.planApprovedAt, item.coderRuns);
}

/**
 * Delete an item, such as one whose loop agent did not start.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function deleteFactoryItem(database: Database.Database, id: string): void {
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
 * An item as the left bar and the session page show it.
 *
 * @param item       - The item
 * @param approvalOn - The plan approval setting of its profile is on
 */
export function factoryItemView(item: FactoryItem, approvalOn: boolean): FactoryItemView {
  const plan = !approvalOn ? 'off' : item.planApprovedAt ? 'approved' : 'open';
  return { id: item.id, key: item.key, title: item.title, plan };
}

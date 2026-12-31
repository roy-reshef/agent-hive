/**
 * Factory items storage.
 *
 * WHAT: one row for each work item whose loop agent AgentHive started: its
 * work folder, item folder, branch and tmux session, the plan approval and
 * how many times the coder started (table factory_items). And one row for
 * each repository of its plan, with its worktree once AgentHive made it, or
 * the reason it could not (table factory_item_repos). The check command of
 * each repository that has one (factory_item_checks), the loops that the gate
 * counts (factory_item_loops), and the rules that its lessons propose
 * (factory_rules).
 * WHY in the DB: the gate of the item reads the approval, the worktrees and
 * the coder runs on each call, and only a request with the control token
 * changes the approval, so the loop agent cannot approve its own plan by
 * writing a file.
 *
 * @module ingest/db/factory-items
 */

import type Database from 'better-sqlite3';
import type { ItemLoops } from '../automation/gate.js';
import type { Lesson } from '../automation/lessons.js';
import type { PlanCheck, PlanRepo } from '../automation/plan-repos.js';
import type { FactoryItemView, FactoryPlanState, FactoryRuleView } from '../../types/automation.js';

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
  for (const table of ['factory_item_repos', 'factory_item_checks', 'factory_item_loops', 'factory_rules']) {
    database.prepare(`DELETE FROM ${table} WHERE item_id = ?`).run(id);
  }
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
 * Store the repositories and the checks of the plan of an item, in place of
 * the ones it had.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param repos    - The repositories of its plan, in order
 * @param checks   - The check command of each repository that has one
 */
export function setPlanRepos(database: Database.Database, id: string, repos: readonly PlanRepo[], checks: readonly PlanCheck[] = []): void {
  const insert = database.prepare('INSERT INTO factory_item_repos (item_id, path, kind, url) VALUES (?, ?, ?, ?)');
  const insertCheck = database.prepare('INSERT INTO factory_item_checks (item_id, path, command) VALUES (?, ?, ?)');
  database.transaction(() => {
    database.prepare('DELETE FROM factory_item_repos WHERE item_id = ?').run(id);
    database.prepare('DELETE FROM factory_item_checks WHERE item_id = ?').run(id);
    for (const repo of repos) insert.run(id, repo.path, repo.kind, repo.url);
    for (const check of checks) insertCheck.run(id, check.path, check.command);
  })();
}

/**
 * The checks of the plan of an item, in the order of the plan.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function planChecksOf(database: Database.Database, id: string): PlanCheck[] {
  return database.prepare('SELECT path, command FROM factory_item_checks WHERE item_id = ? ORDER BY rowid').all(id) as PlanCheck[];
}

/** The loops of an item before the gate counted any. */
const NO_LOOPS: ItemLoops = { planCriticRuns: 0, codeCriticRuns: 0, checkFails: 0, coderUnchecked: false };

/**
 * The loops of an item, as its gate counted them.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function itemLoopsOf(database: Database.Database, id: string): ItemLoops {
  const row = database.prepare(
    `SELECT plan_critic_runs AS planCriticRuns, code_critic_runs AS codeCriticRuns, check_fails AS checkFails, coder_unchecked AS coderUnchecked
     FROM factory_item_loops WHERE item_id = ?`,
  ).get(id) as (Omit<ItemLoops, 'coderUnchecked'> & { coderUnchecked: number }) | undefined;
  return row ? { ...row, coderUnchecked: row.coderUnchecked === 1 } : NO_LOOPS;
}

/**
 * Change the loops of an item.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param change   - The new loops from the current ones
 */
export function updateItemLoops(database: Database.Database, id: string, change: (loops: ItemLoops) => ItemLoops): void {
  database.transaction(() => {
    const next = change(itemLoopsOf(database, id));
    database.prepare(
      `INSERT INTO factory_item_loops (item_id, plan_critic_runs, code_critic_runs, check_fails, coder_unchecked) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(item_id) DO UPDATE SET plan_critic_runs = excluded.plan_critic_runs, code_critic_runs = excluded.code_critic_runs,
       check_fails = excluded.check_fails, coder_unchecked = excluded.coder_unchecked`,
    ).run(id, next.planCriticRuns, next.codeCriticRuns, next.checkFails, next.coderUnchecked ? 1 : 0);
  })();
}

/**
 * Store the rules that the lessons of an item propose. A rule that the item
 * proposed before (open, approved or rejected) is not stored again.
 *
 * WHY: the loop agent writes the whole lessons file each time, also after a
 * comment of yours, and a rule you rejected must not come back.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param lessons  - The rules of the lessons file
 * @param now      - Time of the write (tests pass a fixed one)
 * @returns How many rules are new
 */
export function addItemRules(database: Database.Database, id: string, lessons: readonly Lesson[], now: Date = new Date()): number {
  const known = database.prepare('SELECT 1 FROM factory_rules WHERE item_id = ? AND agent = ? AND rule = ?');
  const insert = database.prepare('INSERT INTO factory_rules (item_id, agent, rule, created_at) VALUES (?, ?, ?, ?)');
  return database.transaction(() => lessons.filter((lesson) => {
    if (known.get(id, lesson.agent, lesson.rule)) return false;
    insert.run(id, lesson.agent, lesson.rule, now.toISOString());
    return true;
  }).length)();
}

/**
 * The rules of an item that wait for you, oldest first.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 */
export function openItemRules(database: Database.Database, id: string): FactoryRuleView[] {
  return database.prepare("SELECT id, agent, rule FROM factory_rules WHERE item_id = ? AND status = 'open' ORDER BY id").all(id) as FactoryRuleView[];
}

/**
 * One rule of an item that waits for you, or undefined.
 *
 * @param database - Open DB connection
 * @param id       - The item id
 * @param ruleId   - The rule id
 */
export function openItemRule(database: Database.Database, id: string, ruleId: number): FactoryRuleView | undefined {
  return database.prepare("SELECT id, agent, rule FROM factory_rules WHERE item_id = ? AND id = ? AND status = 'open'")
    .get(id, ruleId) as FactoryRuleView | undefined;
}

/**
 * Store your decision on a rule.
 *
 * @param database - Open DB connection
 * @param ruleId   - The rule id
 * @param status   - approved or rejected
 * @param now      - Time of the decision (tests pass a fixed one)
 */
export function decideItemRule(database: Database.Database, ruleId: number, status: 'approved' | 'rejected', now: Date = new Date()): void {
  database.prepare('UPDATE factory_rules SET status = ?, decided_at = ? WHERE id = ?').run(status, now.toISOString(), ruleId);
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
 * @param item   - The item
 * @param repos  - The repositories of its plan
 * @param checks - The checks of its plan
 * @param rules  - The rules that its lessons propose and that wait for you
 * @param loops  - The loops of the item, as its gate counted them
 */
export function factoryItemView(
  item: FactoryItem,
  repos: readonly ItemRepo[],
  checks: readonly PlanCheck[] = [],
  rules: readonly FactoryRuleView[] = [],
  loops: ItemLoops = NO_LOOPS,
): FactoryItemView {
  const commands = new Map(checks.map((check) => [check.path, check.command]));
  return {
    id: item.id,
    key: item.key,
    title: item.title,
    plan: planState(item, repos),
    repos: repos.map((repo) => {
      const check = commands.get(repo.path);
      return { path: repo.path, kind: repo.kind, ready: repo.worktree !== null, ...(repo.error && { error: repo.error }), ...(check && { check }) };
    }),
    rules: [...rules],
    loops: { planCritic: loops.planCriticRuns, codeCritic: loops.codeCriticRuns, checkFails: loops.checkFails },
  };
}

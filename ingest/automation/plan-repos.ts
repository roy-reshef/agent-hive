/**
 * The repositories and the checks of a plan: the "Repositories" and "Checks"
 * lists at the end of plan.md.
 *
 * WHAT: the planner ends its plan with one line for each repository that the
 * work item changes: a repository in the work folder, one to clone, or a new
 * one. Then, for each repository that has one, the command that checks it.
 * The loop agent writes the plan to plan.md in the folder of the item, and
 * the gate reads the lists from that write (see gate.ts).
 * WHY a check command in the plan: the repositories differ (make check, pnpm
 * test, pytest), and the planner reads them. You approve the commands with
 * the plan, because AgentHive runs them on your machine.
 * WHY a fixed list: AgentHive, not an agent, clones the repositories and
 * makes their worktrees, so it must know them before the coder starts.
 * WHY so strict: a line that AgentHive cannot read goes back to the loop
 * agent with the format, so it can fix the list. A guess could clone or
 * change the wrong repository.
 *
 * @module ingest/automation/plan-repos
 */

/** The plan file, in the folder of the item. */
export const PLAN_FILE = 'plan.md';

/** Most repositories in one plan. */
export const PLAN_REPOS_MAX = 10;

/** The format of the list, as the planner prompt and the gate show it. */
export const PLAN_REPOS_FORMAT = [
  '## Repositories',
  '- <path in the work folder>',
  '- <path in the work folder>: clone <URL>',
  '- <path in the work folder>: new',
].join('\n');

/** The format of the open questions, as the planner prompt shows it. */
export const PLAN_QUESTIONS_FORMAT = [
  '## Open questions',
  '1. <question> Recommendation: <your answer>',
].join('\n');

/** The format of the checks, as the planner prompt and the gate show it. */
export const PLAN_CHECKS_FORMAT = [
  '## Checks',
  '- <path in the work folder>: <command that checks it, such as make check>',
].join('\n');

/** Longest check command. */
export const CHECK_MAX_CHARS = 300;

/** The check command of one repository of a plan. */
export interface PlanCheck {
  /** The repository, as in the Repositories list */
  path: string;
  /** The command, run in its worktree */
  command: string;
}

/** The repositories, the checks and the open questions of a plan. */
export interface PlanParts {
  repos: PlanRepo[];
  checks: PlanCheck[];
  /** How many open questions the plan has */
  questions: number;
}

/** One repository of a plan. */
export interface PlanRepo {
  /** Its path in the work folder, such as app or team/app */
  path: string;
  /** In the work folder already, to clone, or a new repository */
  kind: 'existing' | 'clone' | 'new';
  /** The clone URL; '' when it is not a clone */
  url: string;
}

/** One folder name of a path in the work folder. */
const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** A clone URL: https, ssh or scp-like (git@host:path), with no spaces. */
const CLONE_URL = /^(https:\/\/|ssh:\/\/|git@)\S+$/;

/** One line of the Checks list: "- path: command". */
const CHECK_LINE = /^[-*]\s+`?([^\s:`]+)`?\s*:\s*(.+?)\s*$/;

/** One line of the list: "- path", "- path: new" or "- path: clone URL". */
const LINE = /^[-*]\s+`?([^\s:`]+)`?(?:\s*:\s*(new|clone\s+`?(\S+?)`?))?\s*$/i;

/**
 * The reason a path in the work folder is not valid, or null.
 *
 * WHY at most two folders: AgentHive finds the repositories of the work
 * folder at most two levels down.
 *
 * @param repoPath - The path, such as team/app
 */
function pathError(repoPath: string): string | null {
  const parts = repoPath.split('/');
  if (parts.length > 2 || parts.some((part) => !SEGMENT.test(part) || part === '.' || part === '..')) {
    return `"${repoPath}" is not a path in the work folder: use one or two folder names, such as app or team/app`;
  }
  return null;
}

/**
 * The repositories of a plan, from the text of plan.md.
 *
 * @param text - The plan
 * @returns The repositories in the order of the list; or the reason the list is missing or not valid
 */
export function parsePlanRepos(text: string): PlanRepo[] | { error: string } {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^#{1,6}\s+Repositories\s*$/i.test(line.trim()));
  if (start === -1) return { error: 'The plan has no "Repositories" section' };
  const repos: PlanRepo[] = [];
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (/^#{1,6}\s/.test(line)) break;
    if (!line) continue;
    const match = LINE.exec(line);
    if (!match) return { error: `AgentHive cannot read this line of the Repositories list: ${line}` };
    const [, repoPath, how, url] = match;
    const bad = pathError(repoPath);
    if (bad) return { error: bad };
    if (repos.some((repo) => repo.path === repoPath)) return { error: `${repoPath} is twice in the Repositories list` };
    if (!how) {
      repos.push({ path: repoPath, kind: 'existing', url: '' });
    } else if (how.toLowerCase() === 'new') {
      repos.push({ path: repoPath, kind: 'new', url: '' });
    } else {
      if (!CLONE_URL.test(url)) return { error: `"${url}" is not a clone URL: use https://, ssh:// or git@` };
      repos.push({ path: repoPath, kind: 'clone', url });
    }
  }
  if (repos.length === 0) return { error: 'The Repositories list of the plan is empty' };
  if (repos.length > PLAN_REPOS_MAX) return { error: `The plan has more than ${PLAN_REPOS_MAX} repositories` };
  return repos;
}

/**
 * The reason the repositories of a plan do not fit the work folder, or null.
 *
 * WHAT: a repository that is there must be in the work folder, and one to
 * clone or to make must not be.
 *
 * @param repos - The repositories of the plan
 * @param known - The paths of the repositories in the work folder
 */
export function checkPlanRepos(repos: readonly PlanRepo[], known: readonly string[]): string | null {
  for (const repo of repos) {
    const there = known.includes(repo.path);
    if (repo.kind === 'existing' && !there) {
      return `${repo.path} is not a repository in the work folder. To clone it, write: - ${repo.path}: clone <URL>`;
    }
    if (repo.kind !== 'existing' && there) return `${repo.path} is in the work folder already. Write it as: - ${repo.path}`;
  }
  return null;
}

/**
 * The section of a plan under a heading: its lines up to the next heading.
 *
 * @param text    - The plan
 * @param heading - The heading text, such as Checks
 * @returns The lines, or null when the plan has no such heading
 */
function sectionLines(text: string, heading: string): string[] | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^#{1,6}\\s+${heading}\\s*$`, 'i').test(line.trim()));
  if (start === -1) return null;
  const rest = lines.slice(start + 1).map((line) => line.trim());
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).filter(Boolean);
}

/**
 * The check commands of a plan. The Checks list is optional.
 *
 * @param text      - The plan
 * @param repoPaths - The repositories of its Repositories list
 * @returns The checks in the order of the list, or the reason the list is not valid
 */
export function parsePlanChecks(text: string, repoPaths: readonly string[]): PlanCheck[] | { error: string } {
  const lines = sectionLines(text, 'Checks') ?? [];
  const checks: PlanCheck[] = [];
  for (const line of lines) {
    const match = CHECK_LINE.exec(line);
    if (!match) return { error: `AgentHive cannot read this line of the Checks list: ${line}` };
    const [, repoPath, raw] = match;
    const command = raw.replace(/^`(.*)`$/, '$1').trim();
    if (!repoPaths.includes(repoPath)) return { error: `${repoPath} in the Checks list is not in the Repositories list` };
    if (checks.some((check) => check.path === repoPath)) return { error: `${repoPath} is twice in the Checks list` };
    if (!command || command.length > CHECK_MAX_CHARS) return { error: `The check of ${repoPath} must be one command of at most ${CHECK_MAX_CHARS} characters` };
    checks.push({ path: repoPath, command });
  }
  return checks;
}

/**
 * The repositories and the checks of plan.md, checked against the work folder.
 *
 * @param text  - The plan
 * @param known - The paths of the repositories in the work folder
 * @returns The lists, or the reason with the format of the lists
 */
export function readPlan(text: string, known: readonly string[]): PlanParts | { error: string } {
  const repos = parsePlanRepos(text);
  const repoReason = 'error' in repos ? repos.error : checkPlanRepos(repos, known);
  const checks = 'error' in repos ? [] : parsePlanChecks(text, repos.map((repo) => repo.path));
  const reason = repoReason ?? ('error' in checks ? checks.error : null);
  if (reason || 'error' in repos || 'error' in checks) {
    return { error: `${reason}. End ${PLAN_FILE} with these sections: one line for each repository that the item changes, then the check command of each repository that has one:\n${PLAN_REPOS_FORMAT}\n${PLAN_CHECKS_FORMAT}` };
  }
  return { repos, checks, questions: (sectionLines(text, 'Open questions') ?? []).filter((line) => /^(\d+[.)]|[-*])\s/.test(line)).length };
}

/**
 * True when you must approve the plan before AgentHive makes its worktrees.
 *
 * WHY a clone, a new repository, a check or an open question always waits
 * for you: a URL can come from the ticket text, the code of a clone runs in
 * its tests, AgentHive runs each check command on your machine, and only you
 * answer a product choice.
 *
 * @param approvalOn - The "Approve the plan" setting
 * @param plan       - The repositories, the checks and the open questions of the plan
 */
export function needsApproval(approvalOn: boolean, plan: { repos: readonly Pick<PlanRepo, 'kind'>[]; checks: readonly unknown[]; questions: number }): boolean {
  return approvalOn || plan.repos.some((repo) => repo.kind !== 'existing') || plan.checks.length > 0 || plan.questions > 0;
}

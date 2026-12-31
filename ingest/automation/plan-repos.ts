/**
 * The repositories of a plan: the "Repositories" list at the end of plan.md.
 *
 * WHAT: the planner ends its plan with one line for each repository that the
 * work item changes: a repository in the work folder, one to clone, or a new
 * one. The loop agent writes the plan to plan.md in the folder of the item,
 * and the gate reads the list from that write (see gate.ts).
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
 * The repositories of plan.md, checked against the work folder.
 *
 * @param text  - The plan
 * @param known - The paths of the repositories in the work folder
 * @returns The repositories, or the reason with the format of the list
 */
export function planRepos(text: string, known: readonly string[]): PlanRepo[] | { error: string } {
  const parsed = parsePlanRepos(text);
  const reason = 'error' in parsed ? parsed.error : checkPlanRepos(parsed, known);
  return reason ? { error: `${reason}. End ${PLAN_FILE} with this section, one line for each repository that the item changes:\n${PLAN_REPOS_FORMAT}` } : parsed as PlanRepo[];
}

/**
 * True when you must approve the plan before AgentHive makes its worktrees.
 *
 * WHY a clone or a new repository always waits for you: a URL can come from
 * the ticket text, and the code of a clone runs in its tests.
 *
 * @param approvalOn - The "Approve the plan" setting
 * @param repos      - The repositories of the plan
 */
export function needsApproval(approvalOn: boolean, repos: readonly Pick<PlanRepo, 'kind'>[]): boolean {
  return approvalOn || repos.some((repo) => repo.kind !== 'existing');
}

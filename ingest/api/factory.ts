/**
 * Software factory API: the work items and the gate of their loop agents.
 *
 *   POST /api/v1/factory/items                   start a work item (StartFactoryItemRequest); { name, id }
 *   POST /api/v1/factory/items/:id/approve-plan  approve its plan, and make its worktrees (ApprovePlanResponse)
 *   POST /api/v1/factory/items/:id/gate          the gate hook of its loop agent: hook input in, hook answer out
 *   POST /api/v1/factory/items/:id/rules/:ruleId approve or reject a rule that its lessons propose (DecideRuleRequest)
 *
 * WHAT: a start makes the item folder in the work folder of the profile,
 * stores the item, and starts its loop agent in the agenthive tmux server, in
 * that folder, with its agents, its gate, and the repositories of the work
 * folder in its first prompt. The gate takes the Repositories list of the
 * plan when the loop agent writes the plan file. After you approve the plan
 * (at once, for a plan that needs no approval), AgentHive clones and fetches
 * the repositories of the plan, makes a worktree of each in the item folder,
 * copies the instruction files that git ignores, and tells the loop agent.
 * Before the code critic, the gate runs the check command of each repository
 * of the plan in its worktree. The rules of the lessons file wait for you; an
 * approved rule goes into the Learned rules setting of its agent.
 * WHY one plan for many repositories: a change across repositories (an API
 * and its client, say) needs one plan, and one coder that sees all of it.
 * WHY AgentHive, not an agent, clones and makes the worktrees: it knows the
 * worktrees of each item, and a clone waits for your approval in code.
 * WHY all but the gate need the control token: the start runs a claude that
 * changes code, the approval lets AgentHive clone and the coder start, and an
 * approved rule goes into the prompts of later items.
 * WHY the gate needs no token: the hook in the pane has none (the pane env is
 * clean, see terminal/shell.ts). The gate approves only a plan whose
 * repositories are all in the work folder, while "Approve the plan" is off.
 *
 * @module ingest/api/factory
 */

import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import { mkdir } from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { Hono, type Context } from 'hono';
import { getConfig } from '../config/index.js';
import type { Profile } from '../config/tool-dirs.js';
import { getDatabase } from '../db/index.js';
import { readAutomationSettings, writeAutomationSetting } from '../db/automation-settings.js';
import {
  addItemRules,
  approveFactoryPlan,
  clearRepoErrors,
  countCoderRun,
  decideItemRule,
  deleteFactoryItem,
  factoryItemsOfTmux,
  getFactoryItem,
  insertFactoryItem,
  itemLoopsOf,
  openItemRule,
  planChecksOf,
  planReposOf,
  setPlanRepos,
  setRepoResult,
  updateItemLoops,
  type FactoryItem,
  type ItemRepo,
} from '../db/factory-items.js';
import { checksDecision, gateAnswer, gateDecision, isPlanWrite, parseGateCall, type GateDecision } from '../automation/gate.js';
import { CHECK_TIMEOUT_MAX_MINUTES, checksReport, commandRunner, runChecks, type RunCommand } from '../automation/checks.js';
import { LESSONS_FILE, LESSON_AGENTS, learnedRules, parseLessons, ruleLine } from '../automation/lessons.js';
import { itemPrompt, loopAgentArgs, loopSettings, loopTmuxName, newItemId } from '../automation/loop-agent.js';
import { PLAN_FILE, needsApproval, readPlan } from '../automation/plan-repos.js';
import { automationSettingDef, automationValues, parseAutomationValue } from '../automation/settings.js';
import type { AutomationValues } from '../automation/run-args.js';
import {
  cloneRepo,
  copyLocalInstructions,
  ensureWorktree,
  fetchOrigin,
  fullPath,
  initRepo,
  itemBranch,
  itemFolder,
  workRepos,
  type WorkRepo,
} from '../automation/worktree.js';
import { getProfilePlanUsage, type UsageWindow } from '../usage/plan-usage.js';
import { CONTROL_TOKEN_HEADER, controlTokenFromEnv, tmuxSocketFromEnv, tokenMatches } from '../terminal/control.js';
import { profileConfigDir, startAgentSession, type AgentTarget } from '../terminal/agent.js';
import { isDirectory, removeFile, shellEnv, writeEnvFile } from '../terminal/shell.js';
import { listSessionPanes, tmuxEnv, type SessionPane } from '../terminal/tmux.js';
import { sendStopRequest } from '../terminal/job-cancel.js';
import { listProfiles } from './profiles.js';
import { parseCells } from './terminal.js';
import { FACTORY_ITEM_ID_REGEX, type ApprovePlanResponse, type DecideRuleResponse } from '../../types/automation.js';
import { AGENT_PROMPT_MAX_CHARS } from '../../types/terminal.js';

const execFileAsync = promisify(execFile);

/** Longest title, key and link of a work item. */
const TITLE_MAX_CHARS = 200;
const KEY_MAX_CHARS = 80;
const LINK_MAX_CHARS = 1_000;

/** How many times AgentHive tries to tell the loop agent, and the pause between two tries. */
const TELL_TRIES = 12;
const TELL_PAUSE_MS = 5_000;

/** Longest git error that the loop agent and the session page get. */
const REASON_MAX_CHARS = 300;

/** Longest output of failed checks that the loop agent gets. */
const CHECKS_REPORT_MAX_CHARS = 12_000;

/** What the routes need. Tests pass fakes. */
export interface FactoryDeps {
  /** Control token; null turns the factory off */
  token: string | null;
  /** The served profiles */
  profiles: () => Profile[];
  /** The user's home folder */
  home: string;
  /** True when a path is a folder */
  isDir: (dir: string) => boolean;
  /** Make a folder, and the folders above it */
  makeDir: (dir: string) => Promise<unknown>;
  /** The repositories of a work folder (see automation/worktree.ts) */
  workRepos: (workFolder: string) => Promise<WorkRepo[]>;
  /** Clone a repository into the work folder */
  cloneRepo: (url: string, target: string) => Promise<void>;
  /** Make a new repository with an empty first commit */
  initRepo: (folder: string) => Promise<void>;
  /** Get the newest commits of origin; never fails */
  fetchOrigin: (repo: string) => Promise<unknown>;
  /** Make a worktree of an item, or use it again */
  ensureWorktree: (repo: string, folder: string, branch: string) => Promise<unknown>;
  /** Copy the instruction files that git ignores into the worktree */
  copyInstructions: (repo: string, worktree: string) => Promise<unknown>;
  /** Run a check command in a worktree; never rejects */
  runCommand: RunCommand;
  /** Start a claude in tmux; rejects when tmux fails */
  startAgent: (target: AgentTarget, size: { cols: number; rows: number }) => Promise<void>;
  /** Session id -> pane of the tagged panes */
  listPanes: () => Promise<Map<string, SessionPane>>;
  /** Type a message into a claude pane, or say why it did not */
  sendPrompt: (paneId: string, text: string) => Promise<{ sent: true } | { error: string }>;
  /** The 5-hour plan usage of a profile in percent, or null when unknown */
  planUsagePercent: (profile: Profile) => Promise<number | null>;
  /** The gate route of an item, as the hook in the pane calls it */
  gateUrl: (id: string) => string;
  /** The agenthive repo, which holds the hook scripts */
  repoRoot: string;
  /** Four hex characters for a new item id */
  random: () => string;
  now: () => Date;
  /** Waits ms milliseconds */
  sleep: (ms: number) => Promise<void>;
}

/**
 * The percent of a 5-hour usage window, or null.
 *
 * WHY null after the window reset: the reading is then older than the
 * window, so its number says nothing.
 *
 * @param window - The 5-hour window of a usage reading, if any
 * @param nowMs  - Current time
 */
export function fiveHourPercent(window: UsageWindow | null | undefined, nowMs: number): number | null {
  if (!window) return null;
  return window.resetsAt && Date.parse(window.resetsAt) <= nowMs ? null : window.percent;
}

/**
 * The deps of a real ingest run.
 *
 * @param env - Process environment
 */
export function defaultFactoryDeps(env: NodeJS.ProcessEnv = process.env): FactoryDeps {
  const socket = tmuxSocketFromEnv(env);
  const repoRoot = env.AGENTHIVE_ROOT || process.cwd();
  const run = (file: string, args: string[], runEnv: NodeJS.ProcessEnv) => execFileAsync(file, args, { timeout: 3_000, env: runEnv });
  return {
    token: controlTokenFromEnv(env),
    profiles: listProfiles,
    home: os.homedir(),
    isDir: isDirectory,
    makeDir: (dir) => mkdir(dir, { recursive: true }),
    workRepos,
    cloneRepo,
    initRepo,
    fetchOrigin,
    ensureWorktree,
    copyInstructions: copyLocalInstructions,
    // WHY the env of a session shell: the commands come from the repositories, and must not get the control token.
    runCommand: commandRunner(shellEnv(env, null)),
    startAgent: (target, size) => startAgentSession(target, size, { socket, repoRoot, env, run, writeEnvFile, removeFile }),
    listPanes: () => listSessionPanes(socket),
    sendPrompt: (paneId, text) => sendStopRequest(paneId, text, {
      socket,
      run: (file, args) => execFileAsync(file, args, { timeout: 3_000, env: tmuxEnv() }),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }, 'approve'),
    planUsagePercent: async (profile) => fiveHourPercent((await getProfilePlanUsage(profile.name, profile.root)).usage?.fiveHour, Date.now()),
    gateUrl: (id) => {
      const { host, port } = getConfig();
      const local = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
      return `http://${local.includes(':') ? `[${local}]` : local}:${port}/api/v1/factory/items/${id}/gate`;
    },
    repoRoot,
    random: () => randomBytes(2).toString('hex'),
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** The text fields of a new item. */
interface ItemFields {
  title: string;
  key: string;
  link: string;
  details: string;
}

/**
 * The title, key, link and details of a new item, checked.
 *
 * @param body - The request body
 * @returns The fields, trimmed; or the reason one is not valid
 */
export function parseItemFields(body: Record<string, unknown>): ItemFields | { error: string } {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const fields = { title: text(body.title), key: text(body.key), link: text(body.link), details: text(body.details) };
  if (!fields.title) return { error: 'Enter a title' };
  if (fields.title.length > TITLE_MAX_CHARS) return { error: `The title is longer than ${TITLE_MAX_CHARS} characters` };
  if (fields.key.length > KEY_MAX_CHARS) return { error: `The id is longer than ${KEY_MAX_CHARS} characters` };
  if (fields.link.length > LINK_MAX_CHARS) return { error: `The link is longer than ${LINK_MAX_CHARS} characters` };
  if (fields.details.length > AGENT_PROMPT_MAX_CHARS) return { error: `The details are longer than ${AGENT_PROMPT_MAX_CHARS} characters` };
  return fields;
}

/**
 * The work folder of a profile, as a full path.
 *
 * @param setting - The "Work folder" setting; '' when it is not set
 * @param home    - The home folder
 * @param isDir   - True when a path is a folder
 * @returns The folder, or the reason a work item cannot start
 */
export function workFolderOf(setting: string, home: string, isDir: (dir: string) => boolean): { dir: string } | { error: string } {
  if (!setting) return { error: 'Set the work folder of this profile in Settings > Automation > Git.' };
  const dir = fullPath(setting, home);
  return isDir(dir) ? { dir } : { error: `The work folder ${setting} is not a folder. Change it in Settings > Automation > Git.` };
}

/**
 * An error as one short line, for the loop agent and the session page.
 *
 * WHY one line: a new line typed into the pane would send the text early.
 *
 * @param err - The error, such as a failed git command
 */
export function reasonOf(err: unknown): string {
  const text = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim();
  return text.length > REASON_MAX_CHARS ? `${text.slice(0, REASON_MAX_CHARS)}…` : text;
}

/**
 * What the loop agent reads when the worktrees of its plan are ready.
 *
 * @param branch - The branch of the item
 * @param repos  - The repositories of the plan, with their worktrees
 */
export function readyText(branch: string, repos: readonly ItemRepo[]): string {
  const where = repos.map((repo) => `${repo.path} at ${repo.worktree}`).join('; ');
  return `The plan is approved, and AgentHive made the worktrees of the plan, each on the branch ${branch}: ${where}. Go on: give the item and the plan to the coder.`;
}

/**
 * Type a message into the pane of the loop agent of an item.
 *
 * WHY more than one try: the message waits while you type in its prompt box
 * or answer a dialog there.
 *
 * @param deps - tmux and a clock
 * @param item - The item
 * @param text - The message, one line
 * @returns True when the loop agent got it
 */
async function tellLoopAgent(deps: FactoryDeps, item: FactoryItem, text: string): Promise<boolean> {
  for (let attempt = 0; attempt < TELL_TRIES; attempt++) {
    if (attempt > 0) await deps.sleep(TELL_PAUSE_MS);
    const pane = [...(await deps.listPanes()).values()].find((each) => each.tmuxSession === item.tmuxSession);
    if (!pane) return false;
    if ('sent' in (await deps.sendPrompt(pane.paneId, text))) return true;
  }
  return false;
}

/**
 * Make the worktrees of the plan of an item, then tell its loop agent.
 *
 * WHAT: for each repository of the plan that has no worktree yet: clone it
 * into the work folder, or make it new, when the plan says so and it is not
 * there yet; get the newest commits of origin; make its worktree at the same
 * path in the item folder on the branch of the item; copy the instruction
 * files that git ignores. It stops at the first failure, stores why, and
 * tells the loop agent to stop.
 *
 * @param deps - git, tmux and a clock
 * @param db   - Open DB
 * @param id   - The item id
 */
export async function makeItemWorktrees(deps: FactoryDeps, db: ReturnType<typeof getDatabase>, id: string): Promise<void> {
  const item = getFactoryItem(db, id);
  if (!item) return;
  clearRepoErrors(db, id);
  for (const repo of planReposOf(db, id)) {
    if (repo.worktree) continue;
    const source = path.join(item.workFolder, repo.path);
    const worktree = path.join(item.folder, repo.path);
    try {
      if (repo.kind === 'clone' && !deps.isDir(source)) await deps.cloneRepo(repo.url, source);
      if (repo.kind === 'new' && !deps.isDir(path.join(source, '.git'))) await deps.initRepo(source);
      await deps.fetchOrigin(source);
      await deps.ensureWorktree(source, worktree, item.branch);
      await deps.copyInstructions(source, worktree);
      setRepoResult(db, id, repo.path, { worktree });
    } catch (err) {
      const reason = reasonOf(err);
      setRepoResult(db, id, repo.path, { error: reason });
      await tellLoopAgent(deps, item, `AgentHive could not make the worktree of ${repo.path}: ${reason} Tell the user, and stop.`);
      return;
    }
  }
  await tellLoopAgent(deps, item, readyText(item.branch, planReposOf(db, id)));
}

/**
 * The factory routes.
 *
 * @param deps - Token, profiles, git, tmux and clock; fakes in tests
 */
export function createFactoryRoutes(deps: FactoryDeps): Hono {
  const routes = new Hono();
  /** The items whose worktrees AgentHive makes now. */
  const preparing = new Set<string>();

  /**
   * Make the worktrees of an item in the background, once at a time.
   *
   * @param id - The item id
   */
  const prepare = (id: string): void => {
    if (preparing.has(id)) return;
    preparing.add(id);
    void makeItemWorktrees(deps, getDatabase(), id).finally(() => preparing.delete(id));
  };

  /** A 403/401 response when the request may not start or approve, else null. */
  const deny = (c: Context): Response | null => {
    if (!deps.token) return c.json({ error: 'The software factory needs terminal control: start the dashboard with agenthive serve' }, 403);
    if (!tokenMatches(deps.token, c.req.header(CONTROL_TOKEN_HEADER))) {
      return c.json({ error: 'Missing or wrong control token' }, 401);
    }
    return null;
  };

  routes.post('/api/v1/factory/items', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return c.json({ error: 'Invalid request' }, 400);
    const cols = parseCells(body.cols, 120);
    const rows = parseCells(body.rows, 32);
    if (cols === null || rows === null) return c.json({ error: 'Invalid terminal size' }, 400);
    const profile = deps.profiles().find((each) => each.name === body.profile);
    const config = profileConfigDir(body.profile, deps.profiles());
    if (!profile || 'error' in config) return c.json({ error: 'error' in config ? config.error : 'Unknown profile' }, 400);
    const fields = parseItemFields(body);
    if ('error' in fields) return c.json({ error: fields.error }, 400);

    const db = getDatabase();
    const values = automationValues(readAutomationSettings(db, profile.name));
    const work = workFolderOf(String(values['git.workFolder']), deps.home, deps.isDir);
    if ('error' in work) return c.json({ error: work.error }, 400);
    if (values.paused === true) return c.json({ error: 'The factory of this profile is paused (Settings > Automation > Loop).' }, 409);
    const runningNames = [...(await deps.listPanes()).values()].map((pane) => pane.tmuxSession);
    const running = factoryItemsOfTmux(db, runningNames).filter((item) => item.profile === profile.name).length;
    const limit = Number(values['limits.pipelines']);
    if (running >= limit) {
      return c.json({ error: `${running} work items of this profile run. The limit is ${limit} (Settings > Automation > Limits).` }, 409);
    }
    const usage = await deps.planUsagePercent(profile);
    const usageLimit = Number(values['limits.usagePercent']);
    if (usage !== null && usage > usageLimit) {
      return c.json({ error: `The 5-hour plan usage of this profile is ${usage}%, above the limit of ${usageLimit}% (Settings > Automation > Limits).` }, 409);
    }
    const args = loopAgentArgs(values, work.dir);
    if ('error' in args) return c.json({ error: args.error }, 400);

    const id = newItemId(fields.key || fields.title, deps.random());
    const folder = itemFolder(String(values['git.worktreeRoot']), work.dir, id, deps.home);
    const branch = itemBranch(String(values['git.branchPattern']), id);
    try {
      await deps.makeDir(folder);
    } catch (err) {
      return c.json({ error: `Could not make the folder of the item: ${reasonOf(err)}` }, 400);
    }
    const repos = await deps.workRepos(work.dir);
    const name = loopTmuxName(id);
    insertFactoryItem(db, {
      id, profile: profile.name, key: fields.key || id, title: fields.title, link: fields.link,
      workFolder: work.dir, folder, branch, tmuxSession: name, createdAt: deps.now().toISOString(), planApprovedAt: null, coderRuns: 0,
    });
    try {
      await deps.startAgent({
        name,
        cwd: folder,
        configDir: config.configDir,
        prompt: itemPrompt({
          key: fields.key || id, title: fields.title, link: fields.link, details: fields.details,
          workFolder: work.dir, planFile: path.join(folder, PLAN_FILE), lessonsFile: path.join(folder, LESSONS_FILE), repos,
        }),
        settings: loopSettings(deps.repoRoot, deps.gateUrl(id), values['loop.writeOnlyWorktree'] === true),
        args,
      }, { cols, rows });
    } catch {
      deleteFactoryItem(db, id);
      return c.json({ error: 'Could not start the loop agent in tmux' }, 502);
    }
    return c.json({ name, id }, 201);
  });

  routes.post('/api/v1/factory/items/:id/approve-plan', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const id = c.req.param('id');
    if (!FACTORY_ITEM_ID_REGEX.test(id)) return c.json({ error: 'Invalid work item id' }, 400);
    const db = getDatabase();
    const item = getFactoryItem(db, id);
    if (!item) return c.json({ error: 'Unknown work item' }, 404);
    if (planReposOf(db, id).length === 0) return c.json({ error: 'The plan of this item has no Repositories list yet.' }, 409);
    approveFactoryPlan(db, id, deps.now());
    prepare(id);
    return c.json({ started: true } satisfies ApprovePlanResponse);
  });

  /**
   * Run the checks of an item before its code critic, and decide on the call.
   *
   * WHAT: the check command of each repository runs in its worktree. When all
   * pass (or the plan has none), the failures in a row go back to 0 and the
   * code critic round is counted. When one fails, the call is refused with the
   * output, and the failures in a row go up by one.
   *
   * @param item   - The item
   * @param values - The current settings of its profile
   */
  const checkedCodeCritic = async (item: FactoryItem, values: AutomationValues): Promise<GateDecision> => {
    const worktrees = new Map(planReposOf(getDatabase(), item.id).map((repo) => [repo.path, repo.worktree]));
    const runs = planChecksOf(getDatabase(), item.id).flatMap((check) => {
      const worktree = worktrees.get(check.path);
      return worktree ? [{ ...check, worktree }] : [];
    });
    const minutes = Math.min(Number(values['checks.timeoutMinutes']) || 1, CHECK_TIMEOUT_MAX_MINUTES);
    const results = await runChecks(runs, deps.runCommand, minutes * 60_000);
    const ok = results.every((result) => result.ok);
    const report = checksReport(results, minutes * 60_000);
    const db = getDatabase();
    updateItemLoops(db, item.id, (loops) => ({ ...loops, coderUnchecked: false, checkFails: ok ? 0 : loops.checkFails + 1 }));
    const decision = checksDecision({ ok, report: report.slice(0, CHECKS_REPORT_MAX_CHARS) }, itemLoopsOf(db, item.id).checkFails, values);
    if ('pass' in decision) updateItemLoops(db, item.id, (loops) => ({ ...loops, codeCriticRuns: loops.codeCriticRuns + 1 }));
    return decision;
  };

  /** The items whose checks run now. WHY: two code critic calls at once must not both run them. */
  const checking = new Set<string>();

  // WHY the body and the repositories of the work folder first: after them,
  // the read, the decision and the count run with no await between them, so
  // two calls cannot both take the last round. The checks of the code critic
  // run after the decision; `checking` keeps a second call out meanwhile.
  routes.post('/api/v1/factory/items/:id/gate', async (c) => {
    const call = parseGateCall(await c.req.json().catch(() => null));
    const id = c.req.param('id');
    const db = getDatabase();
    const found = FACTORY_ITEM_ID_REGEX.test(id) ? getFactoryItem(db, id) : undefined;
    if (!found) return c.json(gateAnswer({ deny: 'AgentHive does not know this work item. Tell the user, and stop.' }));
    if (!call) return c.json(gateAnswer({ deny: 'AgentHive could not read this call. Tell the user, and stop.' }));
    const planFile = path.join(found.folder, PLAN_FILE);
    // WHY only for the plan file: reading the work folder takes time.
    const known = isPlanWrite(call, planFile) ? (await deps.workRepos(found.workFolder)).map((repo) => repo.path) : [];
    const item = getFactoryItem(db, id) ?? found;
    const repos = planReposOf(db, id);
    const values = automationValues(readAutomationSettings(db, item.profile));
    const decision = gateDecision(call, {
      planFile,
      lessonsFile: path.join(found.folder, LESSONS_FILE),
      planWritten: repos.length > 0,
      planApproved: item.planApprovedAt !== null,
      reposReady: repos.length > 0 && repos.every((repo) => repo.worktree !== null),
      coderRuns: item.coderRuns,
      ...itemLoopsOf(db, id),
    }, values, { plan: (text) => readPlan(text, known), lessons: parseLessons });
    if (!('pass' in decision)) return c.json(gateAnswer(decision));
    if (decision.counts === 'coder') {
      countCoderRun(db, id);
      updateItemLoops(db, id, (loops) => ({ ...loops, coderUnchecked: true }));
    }
    if (decision.counts === 'planCritic') updateItemLoops(db, id, (loops) => ({ ...loops, planCriticRuns: loops.planCriticRuns + 1 }));
    if (decision.lessons) addItemRules(db, id, decision.lessons, deps.now());
    if (decision.plan) {
      setPlanRepos(db, id, decision.plan.repos, decision.plan.checks);
      if (!needsApproval(values['approvals.afterPlan'] === true, decision.plan)) {
        approveFactoryPlan(db, id, deps.now());
        prepare(id);
      }
    }
    if (!decision.runChecks) return c.json(gateAnswer(decision));
    if (checking.has(id)) return c.json(gateAnswer({ deny: 'AgentHive runs the checks of this item for another call. Wait for it.' }));
    checking.add(id);
    try {
      return c.json(gateAnswer(await checkedCodeCritic(item, values)));
    } finally {
      checking.delete(id);
    }
  });

  routes.post('/api/v1/factory/items/:id/rules/:ruleId', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const id = c.req.param('id');
    const ruleId = Number(c.req.param('ruleId'));
    if (!FACTORY_ITEM_ID_REGEX.test(id) || !Number.isInteger(ruleId)) return c.json({ error: 'Invalid rule' }, 400);
    const body = await c.req.json().catch(() => null) as { decision?: unknown } | null;
    if (body?.decision !== 'approve' && body?.decision !== 'reject') return c.json({ error: 'Send approve or reject' }, 400);
    const db = getDatabase();
    const item = getFactoryItem(db, id);
    const rule = item ? openItemRule(db, id, ruleId) : undefined;
    if (!item || !rule) return c.json({ error: 'This rule does not wait for a decision' }, 404);
    if (body.decision === 'reject') {
      decideItemRule(db, ruleId, 'rejected', deps.now());
      return c.json({ decided: 'rejected' } satisfies DecideRuleResponse);
    }
    const key = `${LESSON_AGENTS[rule.agent]}.learnedRules`;
    const def = automationSettingDef(key);
    const values = automationValues(readAutomationSettings(db, item.profile));
    const rules = learnedRules(String(values[key] ?? ''));
    const limit = Number(values['limits.learnedRules']);
    if (!def) return c.json({ error: 'This rule does not wait for a decision' }, 404);
    if (rules.length >= limit) {
      return c.json({ error: `The ${rule.agent} has ${rules.length} learned rules, the limit in Settings > Automation > Limits. Delete one in Settings > Automation > Agents first.` }, 409);
    }
    const next = parseAutomationValue(def, [...rules, ruleLine(rule.rule, item.key, deps.now())].join('\n'));
    if ('error' in next) return c.json({ error: `The learned rules of the ${rule.agent} are too long. Delete some in Settings > Automation > Agents first.` }, 409);
    db.transaction(() => {
      writeAutomationSetting(db, item.profile, key, next.value, deps.now());
      decideItemRule(db, ruleId, 'approved', deps.now());
    })();
    return c.json({ decided: 'approved' } satisfies DecideRuleResponse);
  });

  return routes;
}

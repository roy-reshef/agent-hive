/**
 * Software factory API: the work items and the gate of their loop agents.
 *
 *   POST /api/v1/factory/items                   start a work item (StartFactoryItemRequest); { name, id }
 *   POST /api/v1/factory/items/:id/approve-plan  approve its plan, and tell its loop agent (ApprovePlanResponse)
 *   POST /api/v1/factory/items/:id/gate          the gate hook of its loop agent: hook input in, hook answer out
 *
 * WHAT: a start makes the item's worktree from the main branch of the
 * repository, stores the item, and starts its loop agent in the agenthive
 * tmux server, in the worktree, with its agents and its gate.
 * WHY the first two need the control token: one starts a claude that changes
 * code, the other lets the coder start.
 * WHY the gate needs no token: the hook in the pane has none (the pane env is
 * clean, see terminal/shell.ts). The gate approves nothing: it only answers,
 * and counts the starts of the coder.
 *
 * @module ingest/api/factory
 */

import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import os from 'os';
import { promisify } from 'util';
import { Hono, type Context } from 'hono';
import { getConfig } from '../config/index.js';
import type { Profile } from '../config/tool-dirs.js';
import { getDatabase } from '../db/index.js';
import { readAutomationSettings } from '../db/automation-settings.js';
import {
  approveFactoryPlan,
  countCoderRun,
  deleteFactoryItem,
  factoryItemsOfTmux,
  getFactoryItem,
  insertFactoryItem,
} from '../db/factory-items.js';
import { gateAnswer, gateDecision, parseGateCall } from '../automation/gate.js';
import { itemPrompt, loopAgentArgs, loopSettings, loopTmuxName, newItemId } from '../automation/loop-agent.js';
import { automationValues } from '../automation/settings.js';
import { ensureWorktree, itemBranch, itemFolder } from '../automation/worktree.js';
import { getProfilePlanUsage, type UsageWindow } from '../usage/plan-usage.js';
import { CONTROL_TOKEN_HEADER, controlTokenFromEnv, tmuxSocketFromEnv, tokenMatches } from '../terminal/control.js';
import { profileConfigDir, resolveAgentDir, startAgentSession, type AgentTarget } from '../terminal/agent.js';
import { isDirectory, removeFile, writeEnvFile } from '../terminal/shell.js';
import { listSessionPanes, tmuxEnv, type SessionPane } from '../terminal/tmux.js';
import { sendStopRequest } from '../terminal/job-cancel.js';
import { listProfiles } from './profiles.js';
import { parseCells } from './terminal.js';
import { FACTORY_ITEM_ID_REGEX, type ApprovePlanResponse } from '../../types/automation.js';
import { AGENT_PROMPT_MAX_CHARS } from '../../types/terminal.js';

const execFileAsync = promisify(execFile);

/** Longest title, key and link of a work item. */
const TITLE_MAX_CHARS = 200;
const KEY_MAX_CHARS = 80;
const LINK_MAX_CHARS = 1_000;

/** What the loop agent reads after you approve its plan. */
export const PLAN_APPROVED_TEXT = 'The user approved the plan in AgentHive. Go on: give the item and the plan to the coder.';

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
  /** Make the worktree of an item, or use it again (see automation/worktree.ts) */
  ensureWorktree: (repo: string, folder: string, branch: string) => Promise<unknown>;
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
    ensureWorktree,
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
 * The factory routes.
 *
 * @param deps - Token, profiles, git, tmux and clock; fakes in tests
 */
export function createFactoryRoutes(deps: FactoryDeps): Hono {
  const routes = new Hono();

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
    const repo = resolveAgentDir(body.repo, deps.home, deps.isDir);
    if ('error' in repo) return c.json({ error: repo.error }, 400);
    const fields = parseItemFields(body);
    if ('error' in fields) return c.json({ error: fields.error }, 400);

    const db = getDatabase();
    const values = automationValues(readAutomationSettings(db, profile.name));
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
    const args = loopAgentArgs(values);
    if ('error' in args) return c.json({ error: args.error }, 400);

    const id = newItemId(fields.key || fields.title, deps.random());
    const folder = itemFolder(String(values['git.worktreeRoot']), profile.name, id, deps.home);
    const branch = itemBranch(String(values['git.branchPattern']), id);
    try {
      await deps.ensureWorktree(repo.dir, folder, branch);
    } catch (err) {
      return c.json({ error: `Could not make the worktree: ${(err as Error).message}` }, 400);
    }
    const name = loopTmuxName(id);
    insertFactoryItem(db, {
      id, profile: profile.name, key: fields.key || id, title: fields.title, link: fields.link,
      repo: repo.dir, folder, branch, tmuxSession: name, createdAt: deps.now().toISOString(), planApprovedAt: null, coderRuns: 0,
    });
    try {
      await deps.startAgent({
        name,
        cwd: folder,
        configDir: config.configDir,
        prompt: itemPrompt({ key: fields.key || id, title: fields.title, link: fields.link, details: fields.details }),
        settings: loopSettings(deps.repoRoot, deps.gateUrl(id)),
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
    approveFactoryPlan(db, id, deps.now());
    const pane = [...(await deps.listPanes()).values()].find((each) => each.tmuxSession === item.tmuxSession);
    if (!pane) return c.json({ told: false, error: 'The loop agent of this item does not run.' } satisfies ApprovePlanResponse);
    const sent = await deps.sendPrompt(pane.paneId, PLAN_APPROVED_TEXT);
    return c.json(('sent' in sent ? { told: true } : { told: false, error: sent.error }) satisfies ApprovePlanResponse);
  });

  // WHY the body first: after it, the read, the decision and the count run
  // with no await between them, so two calls cannot both take the last round.
  routes.post('/api/v1/factory/items/:id/gate', async (c) => {
    const call = parseGateCall(await c.req.json().catch(() => null));
    const id = c.req.param('id');
    const db = getDatabase();
    const item = FACTORY_ITEM_ID_REGEX.test(id) ? getFactoryItem(db, id) : undefined;
    if (!item) return c.json(gateAnswer({ deny: 'AgentHive does not know this work item. Tell the user, and stop.' }));
    if (!call) return c.json(gateAnswer({ deny: 'AgentHive could not read this call. Tell the user, and stop.' }));
    const decision = gateDecision(
      call,
      { planApproved: item.planApprovedAt !== null, coderRuns: item.coderRuns },
      automationValues(readAutomationSettings(db, item.profile)),
    );
    if ('pass' in decision && decision.coderRun) countCoderRun(db, id);
    return c.json(gateAnswer(decision));
  });

  return routes;
}

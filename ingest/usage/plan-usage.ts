/**
 * Plan usage per profile: the 5-hour session limit and the weekly limits,
 * the same numbers Claude Code's /usage shows.
 *
 * WHY two sources: Claude Code saves its last reading in the profile's
 * .claude.json (`cachedUsageUtilization`). Reading it needs no login token, but
 * it can be old. Live refresh is off by default. When the caller turns it on
 * (deps.live, from the Plan usage setting's ?live=1) and the saved reading is
 * older than LIVE_AFTER_MS, this module asks Anthropic's usage endpoint with
 * the profile's OAuth access token, the same request Claude Code makes.
 *
 * Safety rules:
 * - A live reading is off by default; it happens only when the caller passes
 *   deps.live (the Plan usage setting turns it on and sends ?live=1).
 * - The token is only read and sent to api.anthropic.com. It is never
 *   refreshed, written, logged or returned to callers.
 * - A live answer (or failure) is reused for LIVE_MIN_INTERVAL_MS, so a busy
 *   dashboard sends at most one request per profile every 5 minutes. After
 *   HTTP 429 it waits as long as Anthropic asks (Retry-After), at least
 *   RATE_LIMIT_BACKOFF_MS.
 * - The endpoint is undocumented. Any error falls back to the saved reading.
 *
 * @module ingest/usage/plan-usage
 */

import { readFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

/** Read the saved numbers live when they are older than this. */
export const LIVE_AFTER_MS = 10 * 60 * 1000;
/** Reuse a live answer or failure for this long. */
export const LIVE_MIN_INTERVAL_MS = 5 * 60 * 1000;
/** Minimum wait after Anthropic answers HTTP 429 (too many requests). */
export const RATE_LIMIT_BACKOFF_MS = 10 * 60 * 1000;
/** Anthropic's usage endpoint (the one Claude Code calls for /usage). */
export const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';

/** One limit window: percent used (0-100, above 100 once over) and when it resets. */
export interface UsageWindow {
  percent: number;
  resetsAt: string | null;
}

/** A weekly limit for one model, such as "Fable". */
export interface ScopedLimit {
  label: string;
  percent: number;
  resetsAt: string | null;
}

export interface PlanUsage {
  /** The 5-hour session limit */
  fiveHour: UsageWindow | null;
  /** The weekly limit for all models */
  sevenDay: UsageWindow | null;
  /** Per-model weekly limits */
  scoped: ScopedLimit[];
}

export interface ProfilePlanUsage {
  name: string;
  /** Where the numbers come from: a live request, Claude Code's saved reading, or nothing */
  source: 'live' | 'saved' | 'none';
  /** When the numbers were read (ISO), or null */
  fetchedAt: string | null;
  usage: PlanUsage | null;
  /** Why live numbers are missing (the saved ones may still be shown) */
  error?: string;
}

function toWindow(raw: unknown): UsageWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const { utilization, resets_at: resetsAt } = raw as { utilization?: unknown; resets_at?: unknown };
  if (typeof utilization !== 'number') return null;
  return { percent: utilization, resetsAt: typeof resetsAt === 'string' ? resetsAt : null };
}

/**
 * Normalize a usage payload (live response or the saved `utilization` object).
 *
 * @param raw - Object with `five_hour`, `seven_day` and `limits`
 * @returns The windows, or null when the payload has neither window
 */
export function parsePlanUsage(raw: unknown): PlanUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const fiveHour = toWindow(data.five_hour);
  const sevenDay = toWindow(data.seven_day);
  if (!fiveHour && !sevenDay) return null;

  const limits = Array.isArray(data.limits) ? data.limits : [];
  const scoped = limits.flatMap((limit): ScopedLimit[] => {
    const l = limit as { kind?: unknown; percent?: unknown; resets_at?: unknown; scope?: { model?: { display_name?: unknown } } };
    const label = l.scope?.model?.display_name;
    if (l.kind !== 'weekly_scoped' || typeof label !== 'string' || typeof l.percent !== 'number') return [];
    return [{ label, percent: l.percent, resetsAt: typeof l.resets_at === 'string' ? l.resets_at : null }];
  });
  return { fiveHour, sevenDay, scoped };
}

/**
 * Claude config dir of a profile root: `~/.claude-personal/projects` gives
 * `~/.claude-personal`. A root not named `projects` is used as is.
 */
export function configDirOfRoot(root: string): string {
  const trimmed = root.replace(/\/+$/, '');
  return path.basename(trimmed) === 'projects' ? path.dirname(trimmed) : trimmed;
}

/**
 * Where Claude Code keeps its global config for a config dir. With
 * CLAUDE_CONFIG_DIR set it is `<dir>/.claude.json`; for the default
 * `~/.claude` it is `~/.claude.json`.
 */
export function claudeJsonPaths(configDir: string, home: string): string[] {
  const paths = [path.join(configDir, '.claude.json')];
  if (path.resolve(configDir) === path.join(home, '.claude')) paths.push(path.join(home, '.claude.json'));
  return paths;
}

async function readJson(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

/** Claude Code's saved reading for a config dir, or null when there is none. */
export async function readSavedUsage(
  configDir: string,
  home: string = os.homedir(),
): Promise<{ fetchedAtMs: number; usage: PlanUsage } | null> {
  for (const file of claudeJsonPaths(configDir, home)) {
    try {
      const cached = ((await readJson(file)) as { cachedUsageUtilization?: { fetchedAtMs?: unknown; utilization?: unknown } })
        .cachedUsageUtilization;
      const usage = parsePlanUsage(cached?.utilization);
      if (usage && typeof cached?.fetchedAtMs === 'number') return { fetchedAtMs: cached.fetchedAtMs, usage };
    } catch {
      // Missing or unreadable file: try the next location.
    }
  }
  return null;
}

/** The profile's OAuth access token and its expiry, or null without a login file. */
async function readAccessToken(configDir: string): Promise<{ token: string; expiresAt: number | null } | null> {
  try {
    const oauth = ((await readJson(path.join(configDir, '.credentials.json'))) as {
      claudeAiOauth?: { accessToken?: unknown; expiresAt?: unknown };
    }).claudeAiOauth;
    if (typeof oauth?.accessToken !== 'string' || !oauth.accessToken) return null;
    return { token: oauth.accessToken, expiresAt: typeof oauth.expiresAt === 'number' ? oauth.expiresAt : null };
  } catch {
    return null;
  }
}

/** A live answer or failure; `retryAt` delays the next request (after HTTP 429). */
type LiveResult = { at: number; usage: PlanUsage } | { at: number; error: string; retryAt?: number };

/**
 * Milliseconds to wait from a Retry-After header (seconds or an HTTP date).
 *
 * @returns The wait in ms, or null when the header is missing or invalid
 */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}
const liveCache = new Map<string, LiveResult>();

/** Clear the per-profile live cache (tests). */
export function clearPlanUsageCache(): void {
  liveCache.clear();
}

async function fetchLive(configDir: string, now: number, fetchImpl: typeof fetch): Promise<LiveResult> {
  const login = await readAccessToken(configDir);
  if (!login) return { at: now, error: 'No Claude login found for this profile.' };
  if (login.expiresAt !== null && login.expiresAt <= now) {
    return { at: now, error: 'Login expired. Start Claude Code with this profile to renew it.' };
  }
  try {
    const res = await fetchImpl(USAGE_URL, {
      headers: { Authorization: `Bearer ${login.token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'agenthive' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 429) {
      const wait = Math.max(RATE_LIMIT_BACKOFF_MS, retryAfterMs(res.headers.get('retry-after'), now) ?? 0);
      return {
        at: now,
        retryAt: now + wait,
        error: `Anthropic asked to slow down (HTTP 429). Next live check in ${Math.ceil(wait / 60_000)} min.`,
      };
    }
    if (!res.ok) return { at: now, error: `Live usage request failed (HTTP ${res.status}).` };
    const usage = parsePlanUsage(await res.json());
    return usage ? { at: now, usage } : { at: now, error: 'Live usage answer had no limits.' };
  } catch {
    return { at: now, error: 'Live usage request failed (network).' };
  }
}

/**
 * Plan usage of one profile: the saved reading when it is fresh, else a live
 * reading, else the saved one with the reason live failed.
 *
 * @param name - Profile name
 * @param root - Profile sessions root (its config dir is the parent)
 * @param deps - now, fetch, home and live (opt-in live refresh), injectable for tests
 */
export async function getProfilePlanUsage(
  name: string,
  root: string,
  deps: { now?: number; fetchImpl?: typeof fetch; home?: string; live?: boolean } = {},
): Promise<ProfilePlanUsage> {
  const now = deps.now ?? Date.now();
  // WHY opt-in: a live reading sends the profile's Claude login token to
  // Anthropic. Off unless the caller set deps.live (the ?live=1 the Plan
  // usage setting sends).
  const allowLive = deps.live ?? false;
  const configDir = configDirOfRoot(root);
  const saved = await readSavedUsage(configDir, deps.home);
  const savedResult = (error?: string): ProfilePlanUsage => saved
    ? { name, source: 'saved', fetchedAt: new Date(saved.fetchedAtMs).toISOString(), usage: saved.usage, ...(error && { error }) }
    : { name, source: 'none', fetchedAt: null, usage: null, ...(error && { error }) };

  if (!allowLive || (saved && now - saved.fetchedAtMs < LIVE_AFTER_MS)) return savedResult();

  let live = liveCache.get(configDir);
  const nextTry = live ? ('retryAt' in live && live.retryAt ? live.retryAt : live.at + LIVE_MIN_INTERVAL_MS) : 0;
  if (!live || now >= nextTry) {
    live = await fetchLive(configDir, now, deps.fetchImpl ?? fetch);
    liveCache.set(configDir, live);
  }
  if ('usage' in live) {
    // Prefer whichever reading is newer (Claude Code may have saved one since).
    if (saved && saved.fetchedAtMs > live.at) return savedResult();
    return { name, source: 'live', fetchedAt: new Date(live.at).toISOString(), usage: live.usage };
  }
  return savedResult(live.error);
}

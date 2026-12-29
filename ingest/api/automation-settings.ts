/**
 * Automation settings API.
 *
 *   GET    /api/v1/automation/settings/:profile        the settings of a profile (AutomationSettings)
 *   PUT    /api/v1/automation/settings/:profile/:key   set one; body AutomationSettingUpdate; AutomationSetting
 *   DELETE /api/v1/automation/settings/:profile/:key   back to its default; AutomationSetting
 *
 * WHAT: Settings > Automation reads and changes the values here.
 * WHY a change needs the control token: these values are the prompts and the
 * tools of agents that run with no one watching. Ingest listens on a local
 * port that any web page or local process can call, as for the terminal
 * routes. Reading needs no token, so the page can show the values where
 * terminal control is off (`pnpm dev`).
 *
 * @module ingest/api/automation-settings
 */

import { Hono, type Context } from 'hono';
import { getConfig } from '../config/index.js';
import type { Profile } from '../config/tool-dirs.js';
import { getDatabase } from '../db/index.js';
import { readAutomationSettings, resetAutomationSetting, writeAutomationSetting } from '../db/automation-settings.js';
import { automationSettingDef, automationSettingViews, parseAutomationValue } from '../automation/settings.js';
import { CONTROL_TOKEN_HEADER, controlTokenFromEnv, tokenMatches } from '../terminal/control.js';
import type { AutomationSetting, AutomationSettings } from '../../types/automation.js';

/** What the routes need. Tests pass their own. */
export interface AutomationSettingsDeps {
  /** The profiles of Claude Code */
  profiles: () => Profile[];
  /** The control token; null when terminal control is off */
  token: string | null;
}

/** The deps of the running service. */
export function defaultAutomationSettingsDeps(): AutomationSettingsDeps {
  return { profiles: () => getConfig().profiles.get('claude-code') ?? [], token: controlTokenFromEnv() };
}

/**
 * One setting of a profile as the page shows it.
 *
 * @param profile - Profile name
 * @param key     - Setting key
 */
function settingView(profile: string, key: string): AutomationSetting {
  return automationSettingViews(readAutomationSettings(getDatabase(), profile)).find((each) => each.key === key)!;
}

/**
 * The automation settings routes.
 *
 * @param deps - Profiles and control token
 */
export function createAutomationSettingsRoutes(deps: AutomationSettingsDeps): Hono {
  const routes = new Hono();

  /** A 403/401 response when the request may not change settings, else null. */
  const deny = (c: Context): Response | null => {
    if (!deps.token) return c.json({ error: 'Automation needs terminal control: start the dashboard with agenthive serve' }, 403);
    if (!tokenMatches(deps.token, c.req.header(CONTROL_TOKEN_HEADER))) {
      return c.json({ error: 'Missing or wrong control token' }, 401);
    }
    return null;
  };

  const knownProfile = (name: string): boolean => deps.profiles().some((profile) => profile.name === name);

  routes.get('/api/v1/automation/settings/:profile', (c) => {
    const profile = c.req.param('profile');
    if (!knownProfile(profile)) return c.json({ error: 'Unknown profile' }, 404);
    const body: AutomationSettings = { profile, settings: automationSettingViews(readAutomationSettings(getDatabase(), profile)) };
    return c.json(body);
  });

  routes.put('/api/v1/automation/settings/:profile/:key', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const { profile, key } = c.req.param();
    if (!knownProfile(profile)) return c.json({ error: 'Unknown profile' }, 404);
    const def = automationSettingDef(key);
    if (!def) return c.json({ error: 'Unknown setting' }, 404);
    const body = await c.req.json().catch(() => null) as { value?: unknown } | null;
    const parsed = parseAutomationValue(def, body?.value);
    if ('error' in parsed) return c.json({ error: parsed.error }, 400);
    writeAutomationSetting(getDatabase(), profile, key, parsed.value);
    return c.json(settingView(profile, key));
  });

  routes.delete('/api/v1/automation/settings/:profile/:key', (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const { profile, key } = c.req.param();
    if (!knownProfile(profile)) return c.json({ error: 'Unknown profile' }, 404);
    if (!automationSettingDef(key)) return c.json({ error: 'Unknown setting' }, 404);
    resetAutomationSetting(getDatabase(), profile, key);
    return c.json(settingView(profile, key));
  });

  return routes;
}

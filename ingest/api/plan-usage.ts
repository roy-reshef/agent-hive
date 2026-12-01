/**
 * Plan usage API: GET /api/v1/plan-usage
 *
 * Returns the 5-hour and weekly limit usage of every configured profile (or
 * of one with ?profile=). See ingest/usage/plan-usage.ts for where the
 * numbers come from and the token safety rules.
 *
 * @module ingest/api/plan-usage
 */

import { Hono } from 'hono';
import { listProfiles, UNKNOWN_PROFILE_ERROR } from './profiles.js';
import { getProfilePlanUsage } from '../usage/plan-usage.js';

export const planUsageRoutes = new Hono();

planUsageRoutes.get('/api/v1/plan-usage', async (c) => {
  const wanted = c.req.query('profile');
  // Opt-in: only ?live=1 lets a profile's login token be used (the Plan usage setting).
  const live = c.req.query('live') === '1';
  const all = listProfiles();
  const profiles = wanted ? all.filter((p) => p.name === wanted) : all;
  if (wanted && profiles.length === 0) return c.json(UNKNOWN_PROFILE_ERROR, 400);

  // One entry per profile name (a name maps to one config dir).
  const unique = [...new Map(profiles.map((p) => [p.name, p])).values()];
  const results = await Promise.all(unique.map((p) => getProfilePlanUsage(p.name, p.root, { live })));
  return c.json({ profiles: results });
});

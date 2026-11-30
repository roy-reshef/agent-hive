/**
 * Metrics API
 *
 *   GET /api/v1/overview/metrics?window=today|7d|30d   how long agents waited for you
 *
 * WHAT: the attention metrics of the sessions in the scope (source and
 * profile), from the metrics log (metrics/attention-metrics.ts). One answer
 * has the totals of the window and one entry per local day.
 * WHY its own file: the other overview routes read token totals; this one
 * reads the metrics log only.
 *
 * @module ingest/api/metrics
 */

import { Hono } from 'hono';
import { getDatabase } from '../db/index.js';
import { readLooks, readPhases, type LogScope } from '../db/metrics-log.js';
import { attentionMetrics } from '../metrics/attention-metrics.js';
import { profileFilter, UNKNOWN_PROFILE_ERROR } from './profiles.js';
import { isTraceSource } from '../../types/trace.js';
import type { TimeWindow } from '../../types/overview.js';

export const metricsRoutes = new Hono();

const WINDOWS: readonly string[] = ['today', '7d', '30d'];

metricsRoutes.get('/api/v1/overview/metrics', (c) => {
  const source = c.req.query('source');
  if (source && !isTraceSource(source)) return c.json({ error: 'Invalid source parameter' }, 400);
  const window = c.req.query('window') || 'today';
  if (!WINDOWS.includes(window)) return c.json({ error: 'Invalid window parameter. Must be "today", "7d" or "30d"' }, 400);
  const profile = profileFilter(c.req.query('profile'), 's.id');
  if (profile === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);
  const scope: LogScope = {
    sql: [...(source ? ['s.source = ?'] : []), ...(profile ? [profile.sql] : [])].join(' AND ') || '1 = 1',
    params: [...(source ? [source] : []), ...(profile?.params ?? [])],
  };
  const db = getDatabase();
  return c.json(attentionMetrics(readPhases(db, scope), readLooks(db, scope), window as TimeWindow, Date.now()));
});

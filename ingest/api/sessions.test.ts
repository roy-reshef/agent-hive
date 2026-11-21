/**
 * Sessions API Tests: path hardening and cost helpers.
 *
 * Covers: path traversal hardening and the session cost helpers.
 */

import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { estimateSessionCost, sessionsRoutes, sortByEstimatedCost } from './sessions.js';
import { estimateModelCost } from '../pricing/model-pricing.js';

// ============================================================================
// Utility: build a Hono app with sessions routes mounted
// ============================================================================

function createApp() {
  const app = new Hono();
  app.route('/', sessionsRoutes);
  return app;
}

// ============================================================================
// Session ID path traversal protection — param validation (no DB needed)
// ============================================================================

describe('Session ID path traversal protection', () => {
  it('should reject invalid characters (non-ASCII) in session ID with 400', async () => {
    const app = createApp();
    // Non-ASCII characters are not in the allowed regex set
    const res = await app.request('/api/v1/sessions/test%E2%98%A2');
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Invalid session ID');
  });

  it('should reject spaces in session ID with 400', async () => {
    const app = createApp();
    // Space is not in the allowed character set
    const res = await app.request('/api/v1/sessions/test%20id');
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Invalid session ID');
  });

  it('should reject dot-dot-slash encoded traversal as session ID with 400', async () => {
    const app = createApp();
    // %2e%2e%2f decodes to "../" — Hono captures this as :id segment containing "/"
    const res = await app.request('/api/v1/sessions/%2e%2e%2f');
    expect(res.status).toBe(400);
  });

  it('should reject null bytes in session ID with 400', async () => {
    const app = createApp();
    const res = await app.request('/api/v1/sessions/test%00id');
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain('Invalid session ID');
  });
});

// ============================================================================
// Error response sanitization (onError handler behavior)
// ============================================================================

// ============================================================================
// Session cost per model (no DB needed)
// ============================================================================

describe('estimateSessionCost', () => {
  const opus = { model: 'claude-opus-5-5', inputTokens: 1_000_000, outputTokens: 100_000 };
  const haiku = { model: 'claude-haiku-5-5', inputTokens: 10_000, outputTokens: 1_000 };
  const priceOf = (model: string, usage: { inputTokens: number; outputTokens: number }) => estimateModelCost(model, usage).cost!;
  const totals = { inputTokens: 1_010_000, outputTokens: 101_000 };

  it('prices each model at its own price', () => {
    const { cost, pricingStatus } = estimateSessionCost([opus, haiku], 'claude-haiku-5-5', totals);
    expect(cost).toBeCloseTo(priceOf('claude-opus-5-5', opus) + priceOf('claude-haiku-5-5', haiku), 4);
    expect(pricingStatus).toBe('priced');
  });

  it('uses the latest model for rows without a model', () => {
    const { cost } = estimateSessionCost([{ ...opus, model: '' }, { ...haiku, model: '<synthetic>' }], 'claude-opus-5-5', totals);
    expect(cost).toBeCloseTo(priceOf('claude-opus-5-5', opus) + priceOf('claude-opus-5-5', haiku), 4);
  });

  it('prices the session totals at the latest model without rows', () => {
    expect(estimateSessionCost([], 'claude-opus-5-5', totals).cost).toBe(priceOf('claude-opus-5-5', totals));
  });

  it('splits the cost by token type over all models', () => {
    const { cost, parts } = estimateSessionCost([opus, haiku], 'claude-haiku-5-5', totals);
    expect(parts!.input + parts!.output + parts!.cacheRead + parts!.cacheWrite).toBeCloseTo(cost!, 4);
    expect(parts!.output).toBeCloseTo(estimateModelCost('claude-opus-5-5', opus).parts!.output + estimateModelCost('claude-haiku-5-5', haiku).parts!.output, 6);
    expect(estimateSessionCost([], 'claude-opus-5-5', totals).parts).toEqual(estimateModelCost('claude-opus-5-5', totals).parts);
  });

  it('says partial when a model has no known price', () => {
    const { cost, pricingStatus } = estimateSessionCost([opus, { ...haiku, model: 'no-such-model' }], null, totals);
    expect(cost).toBeCloseTo(priceOf('claude-opus-5-5', opus), 4);
    expect(pricingStatus).toBe('partial');
  });
});

describe('sortByEstimatedCost', () => {
  const s = (id: string, estimatedCost: number | null) => ({ id, estimatedCost });
  const rows = [s('a', 2), s('none', null), s('b', 5), s('c', 2), s('d', 0.5)];
  const ids = (sorted: Array<{ id: string }>) => sorted.map((row) => row.id);

  it('puts the highest cost first, keeps the order of equal costs, and unknown cost last', () => {
    expect(ids(sortByEstimatedCost(rows, 'DESC'))).toEqual(['b', 'a', 'c', 'd', 'none']);
  });

  it('puts the lowest cost first and still puts unknown cost last', () => {
    expect(ids(sortByEstimatedCost(rows, 'ASC'))).toEqual(['d', 'a', 'c', 'b', 'none']);
  });

  it('does not change the input', () => {
    sortByEstimatedCost(rows, 'DESC');
    expect(ids(rows)).toEqual(['a', 'none', 'b', 'c', 'd']);
  });
});

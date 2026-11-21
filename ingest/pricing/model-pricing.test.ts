import { describe, expect, it } from 'vitest';
import { estimateModelCost, rollUpCosts, sumCostParts } from './model-pricing.js';

describe('model pricing', () => {
  it('estimates Claude cache write/read as additive channels', () => {
    const estimate = estimateModelCost('claude-sonnet-4-20250514', {
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cacheReadTokens: 250_000,
      cacheWriteTokens: 50_000,
    });

    expect(estimate.cost).toBe(4.7625);
    expect(estimate.pricingStatus).toBe('priced');
    expect(estimate.canonicalModel).toBe('claude-sonnet-4');
  });

  it('matches model ids with a dash or a dot, and with a prefix before a slash', () => {
    expect(estimateModelCost('claude-opus-4-7', { inputTokens: 0, outputTokens: 1_000_000 }).cost).toBe(25);
    expect(estimateModelCost('claude-opus-4.7', { inputTokens: 0, outputTokens: 1_000_000 }).cost).toBe(25);
    expect(estimateModelCost('anthropic/claude-opus-4-7', { inputTokens: 0, outputTokens: 1_000_000 }).cost).toBe(25);
  });

  // WHY: Claude Code writes ids such as claude-opus-5-5. A base rule (claude-opus-5) placed
  // before its point release would price every Opus 5.5 session at the Opus 5 price.
  it.each([
    // id, canonical model, input, output, cache read, cache write (USD per 1M tokens)
    ['claude-fable-5-2', 'claude-fable-5.2', 8, 40, 0.2, 10],
    ['claude-mythos-5-2', 'claude-mythos-5.2', 8, 40, 0.2, 10],
    ['claude-fable-5-1', 'claude-fable-5.1', 10, 50, 0.25, 12.5],
    ['claude-mythos-5-1', 'claude-mythos-5.1', 10, 50, 0.25, 12.5],
    ['claude-fable-5', 'claude-fable-5', 10, 50, 1, 12.5],
    ['claude-mythos-5', 'claude-mythos-5', 10, 50, 1, 12.5],
    ['claude-opus-5-5', 'claude-opus-5.5', 4, 20, 0.2, 5],
    ['claude-opus-5', 'claude-opus-5', 5, 25, 0.5, 6.25],
    ['claude-sonnet-5-5', 'claude-sonnet-5.5', 2, 10, 0.1, 2.5],
    ['claude-sonnet-5', 'claude-sonnet-5', 2, 10, 0.2, 2.5],
    ['claude-haiku-5-5', 'claude-haiku-5.5', 0.1, 0.5, 0.01, 0.125],
    ['claude-opus-4-8', 'claude-opus-4.8', 5, 25, 0.5, 6.25],
  ] as const)('prices %s as %s on every token channel', (id, canonical, input, output, cacheRead, cacheWrite) => {
    const million = (usage: Partial<Parameters<typeof estimateModelCost>[1]>) =>
      estimateModelCost(id, { inputTokens: 0, outputTokens: 0, ...usage });
    expect(million({ inputTokens: 1_000_000 })).toMatchObject({ cost: input, canonicalModel: canonical });
    expect(million({ outputTokens: 1_000_000 }).cost).toBe(output);
    expect(million({ cacheReadTokens: 1_000_000 }).cost).toBe(cacheRead);
    expect(million({ cacheWriteTokens: 1_000_000 }).cost).toBe(cacheWrite);
  });

  it('prices a dated base id as its base model, not as a point release', () => {
    expect(estimateModelCost('claude-opus-5-20260301', { inputTokens: 0, outputTokens: 0 }).canonicalModel).toBe('claude-opus-5');
    expect(estimateModelCost('claude-sonnet-5-20260301', { inputTokens: 0, outputTokens: 0 }).canonicalModel).toBe('claude-sonnet-5');
  });

  it('returns unknown for unpriced models', () => {
    expect(estimateModelCost('no-such-model', { inputTokens: 1_000_000, outputTokens: 0 })).toMatchObject({
      cost: null,
      pricingStatus: 'unknown',
    });
  });

  it('rolls up partial costs when some models are unknown', () => {
    const rollup = rollUpCosts([
      estimateModelCost('claude-haiku-4-5', { inputTokens: 1_000_000, outputTokens: 0 }),
      estimateModelCost('unknown-model', { inputTokens: 1_000_000, outputTokens: 0 }),
    ]);

    expect(rollup).toEqual({
      cost: 1,
      pricingStatus: 'partial',
      pricedCount: 1,
      unknownCount: 1,
    });
  });
});

// WHY: the cost tooltip shows what each token type costs.
describe('cost parts', () => {
  // Opus 5.5: $4 input, $20 output, $0.20 cache read, $5 cache write per 1M tokens.
  const usage = { inputTokens: 10_000, outputTokens: 1_000_000, cacheReadTokens: 100_000_000, cacheWriteTokens: 2_000_000, reasoningTokens: 500_000 };

  it('splits the cost by token type, with thinking in the output part', () => {
    const estimate = estimateModelCost('claude-opus-5-5', usage);
    expect(estimate.parts).toEqual({ input: 0.04, output: 30, cacheRead: 20, cacheWrite: 10 });
    expect(estimate.cost).toBe(60.04);
  });

  it('has no parts for a model without a price', () => {
    expect(estimateModelCost('no-such-model', usage).parts).toBeUndefined();
  });

  it('adds the parts of the priced models and skips the others', () => {
    const parts = sumCostParts([
      estimateModelCost('claude-opus-5-5', usage),
      estimateModelCost('claude-haiku-5-5', { inputTokens: 1_000_000, outputTokens: 0 }),
      estimateModelCost('no-such-model', usage),
    ]);
    expect(parts).toEqual({ input: 0.14, output: 30, cacheRead: 20, cacheWrite: 10 });
  });

  it('gives no parts when no model has a price', () => {
    expect(sumCostParts([estimateModelCost('no-such-model', usage)])).toBeUndefined();
  });
});

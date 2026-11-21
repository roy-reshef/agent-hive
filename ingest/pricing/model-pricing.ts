/**
 * Model pricing registry for overview cost estimates.
 *
 * WHAT: the price of each Claude model, and the cost estimate of a token usage.
 * Units: USD per 1M tokens.
 * WHY an estimate: Claude Code does not record cost in its session files.
 */

import type { CostParts } from '@/types/trace';
import { normalizeModelName } from './normalize-model.js';

export type PricingStatus = 'priced' | 'partial' | 'unknown';

export interface TokenUsageForPricing {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
}

export interface ModelCostEstimate {
  cost: number | null;
  pricingStatus: PricingStatus;
  canonicalModel?: string;
  /** Cost of each token type; set when `cost` is set. */
  parts?: CostParts;
}

export interface CostRollup {
  cost: number | null;
  pricingStatus: PricingStatus;
  pricedCount: number;
  unknownCount: number;
}

interface PricingRule {
  canonicalModel: string;
  match: RegExp[];
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

const PRICING_RULES: PricingRule[] = [
  // Claude: Anthropic's pricing page (platform.claude.com/docs/en/about-claude/pricing), checked 2026-11-13.
  // Cache writes use the 5-minute price; the session totals do not keep 5-minute and 1-hour writes apart.
  // A rule for a point release comes before the rule for its base model, which matches only the bare or dated id.
  anthropic('claude-fable-5.2', [/^claude-fable-5[-_.]?2(?:$|[-_.])/], 8, 40, 0.2, 10),
  anthropic('claude-mythos-5.2', [/^claude-mythos-5[-_.]?2(?:$|[-_.])/], 8, 40, 0.2, 10),
  anthropic('claude-fable-5.1', [/^claude-fable-5[-_.]?1(?:$|[-_.])/], 10, 50, 0.25, 12.5),
  anthropic('claude-mythos-5.1', [/^claude-mythos-5[-_.]?1(?:$|[-_.])/], 10, 50, 0.25, 12.5),
  anthropic('claude-fable-5', [/^claude-fable-5(?:$|-[0-9]{8}|[-_.]20)/], 10, 50, 1, 12.5),
  anthropic('claude-mythos-5', [/^claude-mythos-5(?:$|-[0-9]{8}|[-_.]20)/], 10, 50, 1, 12.5),
  anthropic('claude-opus-5.5', [/^claude-opus-5[-_.]?5(?:$|[-_.])/], 4, 20, 0.2, 5),
  anthropic('claude-opus-5', [/^claude-opus-5(?:$|-[0-9]{8}|[-_.]20)/], 5, 25, 0.5, 6.25),
  anthropic('claude-sonnet-5.5', [/^claude-sonnet-5[-_.]?5(?:$|[-_.])/], 2, 10, 0.1, 2.5),
  anthropic('claude-sonnet-5', [/^claude-sonnet-5(?:$|-[0-9]{8}|[-_.]20)/], 2, 10, 0.2, 2.5),
  // Haiku 5.5 costs 5x more for a request whose prompt is over 100K tokens. Cost is estimated from session
  // totals, not per request, so a long session would pass any such limit: the rule uses the price up to 100K.
  anthropic('claude-haiku-5.5', [/^claude-haiku-5[-_.]?5(?:$|[-_.])/], 0.1, 0.5, 0.01, 0.125),
  anthropic('claude-opus-4.8', [/^claude-opus-4[-_.]?8(?:$|[-_.])/], 5, 25, 0.5, 6.25),
  anthropic('claude-opus-4.7', [/^claude-opus-4[-_.]?7(?:$|[-_.])/], 5, 25, 0.5, 6.25),
  anthropic('claude-opus-4.6', [/^claude-opus-4[-_.]?6(?:$|[-_.])/], 5, 25, 0.5, 6.25),
  anthropic('claude-opus-4.5', [/^claude-opus-4[-_.]?5(?:$|[-_.])/], 5, 25, 0.5, 6.25),
  anthropic('claude-opus-4.1', [/^claude-opus-4[-_.]?1(?:$|[-_.])/], 15, 75, 1.5, 18.75),
  anthropic('claude-opus-4', [/^claude-opus-4(?:$|-[0-9]{8}|[-_.]20)/], 15, 75, 1.5, 18.75),
  anthropic('claude-sonnet-4.6', [/^claude-sonnet-4[-_.]?6(?:$|[-_.])/], 3, 15, 0.3, 3.75),
  anthropic('claude-sonnet-4.5', [/^claude-sonnet-4[-_.]?5(?:$|[-_.])/], 3, 15, 0.3, 3.75),
  anthropic('claude-sonnet-4', [/^claude-sonnet-4(?:$|-[0-9]{8}|[-_.]20)/], 3, 15, 0.3, 3.75),
  anthropic('claude-haiku-4.5', [/^claude-haiku-4[-_.]?5(?:$|[-_.])/], 1, 5, 0.1, 1.25),
  anthropic('claude-haiku-3.5', [/^claude-haiku-3[-_.]?5(?:$|[-_.])/], 0.8, 4, 0.08, 1),
];

/** One Claude price rule (USD per 1M tokens). */
function anthropic(
  canonicalModel: string,
  match: RegExp[],
  inputPerMillion: number,
  outputPerMillion: number,
  cacheReadPerMillion: number,
  cacheWritePerMillion: number,
): PricingRule {
  return { canonicalModel, match, inputPerMillion, outputPerMillion, cacheReadPerMillion, cacheWritePerMillion };
}

/**
 * Estimate the cost of a token usage of one model.
 *
 * WHAT: each token type times its price. Thinking tokens are billed as output.
 * WHY cache tokens apart: Claude reports cache reads and writes apart from the
 * input tokens, so each one has its own price and nothing is counted twice.
 *
 * @returns The cost and its parts, or `unknown` for a model without a price
 */
export function estimateModelCost(
  model: string | null | undefined,
  usage: TokenUsageForPricing,
): ModelCostEstimate {
  const rule = findPricingRule(model);
  if (!rule) {
    return { cost: null, pricingStatus: 'unknown' };
  }

  const outputTokens = usage.outputTokens + (usage.reasoningTokens ?? 0);
  const input = (usage.inputTokens / 1_000_000) * rule.inputPerMillion;
  const output = (outputTokens / 1_000_000) * rule.outputPerMillion;
  const cacheRead = ((usage.cacheReadTokens ?? 0) / 1_000_000) * rule.cacheReadPerMillion;
  const cacheWrite = ((usage.cacheWriteTokens ?? 0) / 1_000_000) * rule.cacheWritePerMillion;

  return {
    cost: roundCost(input + output + cacheRead + cacheWrite),
    pricingStatus: 'priced',
    canonicalModel: rule.canonicalModel,
    parts: {
      input: roundCost(input),
      output: roundCost(output),
      cacheRead: roundCost(cacheRead),
      cacheWrite: roundCost(cacheWrite),
    },
  };
}

/**
 * Sum of the cost parts of several estimates (one per model of a session).
 *
 * WHY: the cost tooltip shows what each token type costs. A session can use
 * more than one model, so the parts of each model are added.
 * WHAT: adds the parts of the priced estimates and skips the others, like
 * rollUpCosts does for the cost.
 *
 * @returns The summed parts, or undefined when no estimate has a price
 */
export function sumCostParts(estimates: ModelCostEstimate[]): CostParts | undefined {
  const priced = estimates.flatMap((estimate) => (estimate.parts ? [estimate.parts] : []));
  if (priced.length === 0) return undefined;
  const total = (key: keyof CostParts) => roundCost(priced.reduce((sum, parts) => sum + parts[key], 0));
  return { input: total('input'), output: total('output'), cacheRead: total('cacheRead'), cacheWrite: total('cacheWrite') };
}

export function rollUpCosts(estimates: ModelCostEstimate[]): CostRollup {
  let cost = 0;
  let pricedCount = 0;
  let unknownCount = 0;

  for (const estimate of estimates) {
    if (estimate.cost === null) {
      unknownCount += 1;
      continue;
    }

    pricedCount += 1;
    cost += estimate.cost;
  }

  if (pricedCount === 0) {
    return { cost: null, pricingStatus: 'unknown', pricedCount, unknownCount };
  }

  return {
    cost: roundCost(cost),
    pricingStatus: unknownCount > 0 ? 'partial' : 'priced',
    pricedCount,
    unknownCount,
  };
}

function findPricingRule(model: string | null | undefined): PricingRule | null {
  const normalized = normalizeModelName(model);
  if (!normalized) return null;
  return PRICING_RULES.find((rule) => rule.match.some((pattern) => pattern.test(normalized))) ?? null;
}

function roundCost(cost: number): number {
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/**
 * Ingest Provider Registry
 *
 * WHAT: maps each provider id to its implementation.
 *
 * WHY a Record keyed by TraceSource: when a new id is added to TRACE_SOURCES,
 * this file fails to compile until the provider is registered here.
 *
 * @see ./types.ts for the contract and the steps to add a provider
 */

import type { TraceSource } from '@/types/trace';
import { claudeCodeProvider } from './claude-code';
import type { IngestProvider } from './types';

export const PROVIDERS: Record<TraceSource, IngestProvider> = {
  'claude-code': claudeCodeProvider,
};

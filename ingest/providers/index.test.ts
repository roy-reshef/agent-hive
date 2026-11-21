/**
 * Tests for the provider registry and the config that derives from it.
 */

import { describe, expect, it } from 'vitest';
import { TRACE_SOURCES } from '@/types/trace';
import { TOOL_DIR_REGISTRY } from '../config/tool-dirs';
import { PROVIDERS } from './index';

describe('PROVIDERS', () => {
  it('has one provider per TRACE_SOURCES id, registered under its own id', () => {
    expect(Object.keys(PROVIDERS).sort()).toEqual([...TRACE_SOURCES].sort());
    for (const id of TRACE_SOURCES) {
      expect(PROVIDERS[id].id).toBe(id);
    }
  });

  it('feeds every provider dir config into TOOL_DIR_REGISTRY', () => {
    expect(TOOL_DIR_REGISTRY).toEqual(
      TRACE_SOURCES.map((id) => ({
        type: id,
        displayName: PROVIDERS[id].displayName,
        ...PROVIDERS[id].dirs,
      }))
    );
  });
});

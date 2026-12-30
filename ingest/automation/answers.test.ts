/**
 * Answer schema tests
 *
 * WHY: claude checks the answer against its schema, and AgentHive reads
 * every field. A field that is not required could be missing, and an extra
 * field would be lost.
 */

import { describe, expect, it } from 'vitest';
import { WORK_ANSWER_SCHEMA } from './answers.js';

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; items?: Schema };

/** Every object schema in a schema, itself first. */
function objects(schema: Schema): Schema[] {
  const inner = [...Object.values(schema.properties ?? {}), ...(schema.items ? [schema.items] : [])];
  return [...(schema.type === 'object' ? [schema] : []), ...inner.flatMap(objects)];
}

describe('WORK_ANSWER_SCHEMA', () => {
  it('requires every field of every object, and allows no other field', () => {
    const all = objects(WORK_ANSWER_SCHEMA as Schema);
    expect(all).toHaveLength(2);
    for (const each of all) {
      expect(each.required).toEqual(Object.keys(each.properties ?? {}));
      expect(each.additionalProperties).toBe(false);
    }
  });

  it('asks for the id, title, link and details of each item', () => {
    const item = (WORK_ANSWER_SCHEMA as Schema).properties?.items.items;
    expect(Object.keys(item?.properties ?? {})).toEqual(['id', 'title', 'link', 'details']);
  });
});

/**
 * Answer schema tests
 *
 * WHY: claude checks each answer against its schema, and the pipeline reads
 * every field. A field that is not required could be missing, and an extra
 * field would be lost.
 */

import { describe, expect, it } from 'vitest';
import { ANSWER_SCHEMAS } from './answers.js';

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; items?: Schema };

/** Every object schema in a schema, itself first. */
function objects(schema: Schema): Schema[] {
  const inner = [...Object.values(schema.properties ?? {}), ...(schema.items ? [schema.items] : [])];
  return [...(schema.type === 'object' ? [schema] : []), ...inner.flatMap(objects)];
}

describe('ANSWER_SCHEMAS', () => {
  it('has a schema for the work agent and each stage', () => {
    expect(Object.keys(ANSWER_SCHEMAS)).toEqual(['work', 'sanitize', 'plan', 'code', 'review']);
  });

  it('requires every field of every object, and allows no other field', () => {
    for (const [agent, schema] of Object.entries(ANSWER_SCHEMAS)) {
      for (const each of objects(schema as Schema)) {
        expect(each.required, agent).toEqual(Object.keys(each.properties ?? {}));
        expect(each.additionalProperties, agent).toBe(false);
      }
    }
  });

  it('asks the sanitizer for the repository folder and the review for its verdict', () => {
    expect(Object.keys((ANSWER_SCHEMAS.sanitize as Schema).properties ?? {})).toContain('repository');
    expect(Object.keys((ANSWER_SCHEMAS.review as Schema).properties ?? {})).toEqual(['approved', 'findings']);
  });
});

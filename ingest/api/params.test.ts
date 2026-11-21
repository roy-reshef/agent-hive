import { describe, expect, it } from 'vitest';
import { clampLimit, isValidSessionId, MAX_PAGE_LIMIT, parsePagination } from './params';

describe('isValidSessionId', () => {
  it('accepts ids of letters, digits and :-_.', () => {
    expect(isValidSessionId('abc-123_x.y:z')).toBe(true);
  });

  it('rejects empty, too long and other characters', () => {
    expect(isValidSessionId('')).toBe(false);
    expect(isValidSessionId('a'.repeat(257))).toBe(false);
    expect(isValidSessionId('../etc')).toBe(false);
    expect(isValidSessionId('a b')).toBe(false);
  });
});

describe('parsePagination', () => {
  it('uses the defaults when no value is given', () => {
    expect(parsePagination(undefined, undefined, 50)).toEqual({ limit: 50, offset: 0 });
  });

  it('caps the limit', () => {
    expect(parsePagination('5000', '10', 50)).toEqual({ limit: MAX_PAGE_LIMIT, offset: 10 });
  });

  it('rejects a negative or non-numeric limit or offset', () => {
    expect(parsePagination('-1', undefined, 50)).toEqual({ error: 'Invalid limit parameter, must be non-negative integer' });
    expect(parsePagination('abc', undefined, 50)).toEqual({ error: 'Invalid limit parameter, must be non-negative integer' });
    expect(parsePagination('10', '-5', 50)).toEqual({ error: 'Invalid offset parameter, must be non-negative integer' });
  });
});

describe('clampLimit', () => {
  it('uses the fallback for a missing or non-numeric value', () => {
    expect(clampLimit(undefined, 10, 50)).toBe(10);
    expect(clampLimit('abc', 10, 50)).toBe(10);
  });

  it('keeps the limit between 1 and max', () => {
    expect(clampLimit('0', 10, 50)).toBe(1);
    expect(clampLimit('-3', 10, 50)).toBe(1);
    expect(clampLimit('500', 10, 50)).toBe(50);
    expect(clampLimit('20', 10, 50)).toBe(20);
  });
});

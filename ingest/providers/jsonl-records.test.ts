/**
 * JSONL record reader tests
 *
 * WHY: the full parse and the append parse of a JSONL provider split records
 * with this reader. The byte offsets it returns are where the next read
 * starts, so an off-by-one loses or repeats a record.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { readJsonlRecords, type JsonlRecord } from './jsonl-records';

describe('readJsonlRecords', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'jsonl-records-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  async function read(content: string | Buffer, options?: Parameters<typeof readJsonlRecords>[1]): Promise<JsonlRecord[]> {
    const file = join(dir, 'f.jsonl');
    writeFileSync(file, content);
    const records: JsonlRecord[] = [];
    for await (const record of readJsonlRecords(file, options)) records.push(record);
    return records;
  }

  it('returns each line with its number and the offset after it', async () => {
    expect(await read('{"a":1}\n\n{"b":2}\r\n')).toEqual([
      { line: '{"a":1}', lineNumber: 1, endOffset: 8, terminated: true },
      { line: '', lineNumber: 2, endOffset: 9, terminated: true },
      { line: '{"b":2}', lineNumber: 3, endOffset: 18, terminated: true },
    ]);
  });

  it('starts at an offset and continues the line numbers', async () => {
    expect(await read('{"a":1}\n{"b":2}\n', { startOffset: 8, startLine: 1 })).toEqual([
      { line: '{"b":2}', lineNumber: 2, endOffset: 16, terminated: true },
    ]);
  });

  it('returns a valid last line without a newline, not marked as terminated', async () => {
    expect(await read('{"a":1}\n{"b":2}')).toEqual([
      { line: '{"a":1}', lineNumber: 1, endOffset: 8, terminated: true },
      { line: '{"b":2}', lineNumber: 2, endOffset: 15, terminated: false },
    ]);
  });

  it('leaves out a last line that is still being written', async () => {
    const records = await read('{"a":1}\n{"b":');
    expect(records.map((record) => record.line)).toEqual(['{"a":1}']);
    expect(records.at(-1)?.endOffset).toBe(8);
  });

  it('counts bytes, not characters, for multi-byte text and long lines', async () => {
    const long = JSON.stringify({ text: 'ש'.repeat(100_000) });
    const records = await read(`${long}\n{"x":1}\n`);
    expect(records[0].endOffset).toBe(Buffer.byteLength(long) + 1);
    expect(records[1]).toMatchObject({ line: '{"x":1}', lineNumber: 2 });
  });
});

/**
 * JSONL Record Reader
 *
 * WHAT: reads the lines of a JSONL file from a byte offset to its end, with
 * the byte offset after each line, in one pass.
 *
 * WHY: a JSONL provider resumes its next read at the offset after the last
 * record it read. The full parse and the append parse must split the file
 * the same way, or a live session shows other rows than after a reindex.
 * Any provider whose sessions are append-only JSONL files can use it.
 */

import * as fs from 'fs';

export interface JsonlRecord {
  /** The line text, without the line break. */
  line: string;
  /** 1-based line number in the file. */
  lineNumber: number;
  /** Byte offset just after this record (and its '\n', when it has one). */
  endOffset: number;
  /** False for a last line without '\n' (see readJsonlRecords). */
  terminated: boolean;
}

export interface JsonlReadOptions {
  /** Byte offset to start at (default 0). */
  startOffset?: number;
  /** Lines before startOffset (default 0). */
  startLine?: number;
}

/** True when the text is one complete JSON value. */
function isCompleteJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}

/**
 * Read the records of a JSONL file from `startOffset` to its end.
 *
 * A record is a line that ends with '\n'. The last line also counts without
 * '\n' when it is valid JSON: a finished file whose writer left out the final
 * newline. Any other last line is still being written; it is not returned, and
 * the last `endOffset` stops before it, so the next read starts at it.
 */
export async function* readJsonlRecords(
  filePath: string,
  options: JsonlReadOptions = {}
): AsyncGenerator<JsonlRecord> {
  let offset = options.startOffset ?? 0;
  let lineNumber = options.startLine ?? 0;
  let pending: Buffer[] = [];
  let pendingLength = 0;

  const stream = fs.createReadStream(filePath, { start: offset });
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    let start = 0;
    for (let newline = chunk.indexOf(10, start); newline !== -1; newline = chunk.indexOf(10, start)) {
      const part = chunk.subarray(start, newline);
      const lineBuffer = pendingLength > 0 ? Buffer.concat([...pending, part]) : part;
      pending = [];
      pendingLength = 0;
      offset += lineBuffer.length + 1;
      lineNumber++;
      yield { line: stripCr(lineBuffer.toString('utf8')), lineNumber, endOffset: offset, terminated: true };
      start = newline + 1;
    }

    if (start < chunk.length) {
      pending.push(chunk.subarray(start));
      pendingLength += chunk.length - start;
    }
  }

  if (pendingLength > 0) {
    const tail = stripCr(Buffer.concat(pending).toString('utf8'));
    if (isCompleteJson(tail)) {
      yield { line: tail, lineNumber: lineNumber + 1, endOffset: offset + pendingLength, terminated: false };
    }
  }
}

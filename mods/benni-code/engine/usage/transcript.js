// What one line of a Claude Code transcript says was used, and reading only the lines added to a file.

import { closeSync, openSync, readSync } from "node:fs";
import { createHash } from "node:crypto";

const CHUNK_BYTES = 4 * 1024 * 1024;
const TAIL_BYTES = 64;
const NEWLINE = 10;
const USAGE_MARKER = Buffer.from('"usage"');
const ASSISTANT_MARKER = Buffer.from('"assistant"');
/** Claude Code's own placeholders: they never reached the API. */
const SYNTHETIC_MODEL = "<synthetic>";

const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

const tokensOf = (usage) => ({
  input: count(usage.input_tokens),
  cacheRead: count(usage.cache_read_input_tokens),
  cacheWrite: count(usage.cache_creation_input_tokens),
  cacheWrite1h: count(usage.cache_creation?.ephemeral_1h_input_tokens),
  output: count(usage.output_tokens),
  thinking: Math.min(count(usage.output_tokens), count(usage.output_tokens_details?.thinking_tokens)),
});

/**
 * The messages a transcript line carries usage for: the answer itself, plus one per call to an
 * advisor, which runs another model and is absent from the answer's own totals.
 */
export function usageOfLine(line) {
  const { type, message, requestId, timestamp } = line;
  const usage = message?.usage;
  const at = Date.parse(timestamp);
  if (type !== "assistant" || !usage || !message.model || message.model === SYNTHETIC_MODEL || Number.isNaN(at)) return [];
  const id = message.id ?? requestId ?? line.uuid;
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : [];
  const shared = { at, fast: usage.speed === "fast", usOnly: usage.inference_geo === "us" };
  const answer = { id, model: message.model, calls: Math.max(1, iterations.filter((step) => step?.type === "message").length), ...shared, ...tokensOf(usage) };
  const advisors = iterations.flatMap((step, index) => (step?.type === "advisor_message" && step.model
    ? [{ id: `${id}:advisor:${index}`, model: step.model, calls: 1, ...shared, ...tokensOf(step) }]
    : []));
  return [answer, ...advisors];
}

const COUNTED = ["input", "cacheRead", "cacheWrite", "cacheWrite1h", "output", "thinking", "calls"];

/** Streaming writes the same message several times, its counts growing: the largest of each is the final one. */
export function sameMessage(one, other) {
  const merged = { ...one, at: Math.min(one.at, other.at) };
  for (const field of COUNTED) merged[field] = Math.max(one[field], other[field]);
  return merged;
}

const fingerprint = (bytes) => createHash("sha1").update(bytes).digest("hex");

function bytesAt(file, start, length) {
  const buffer = Buffer.alloc(length);
  return buffer.subarray(0, readSync(file, buffer, 0, length, start));
}

function parsed(line) {
  if (!line.includes(USAGE_MARKER) || !line.includes(ASSISTANT_MARKER)) return null;
  try {
    return JSON.parse(line.toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Hands `onLine` every line after `known.offset` that may carry usage, and returns where the next
 * read starts. A file rewritten since then is read whole, after `onRestart`.
 */
export function readNewLines(path, known, { onRestart, onLine }) {
  const file = openSync(path, "r");
  try {
    const continues = known.offset > 0
      && fingerprint(bytesAt(file, Math.max(0, known.offset - TAIL_BYTES), Math.min(TAIL_BYTES, known.offset))) === known.tail;
    let offset = continues ? known.offset : 0;
    if (!continues) onRestart();
    const hand = (line) => { const value = parsed(line); if (value) onLine(value); };
    let position = offset;
    let pieces = [];
    const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
    for (let length = readSync(file, chunk, 0, CHUNK_BYTES, position); length > 0; length = readSync(file, chunk, 0, CHUNK_BYTES, position)) {
      let start = 0;
      for (let end = chunk.indexOf(NEWLINE); end !== -1 && end < length; end = chunk.indexOf(NEWLINE, start)) {
        const rest = chunk.subarray(start, end);
        hand(pieces.length > 0 ? Buffer.concat([...pieces, rest]) : rest);
        pieces = [];
        start = end + 1;
      }
      if (start > 0) offset = position + start;
      if (start < length) pieces.push(Buffer.from(chunk.subarray(start, length)));
      position += length;
    }
    // A last line without its newline may still be growing: count it, and read it again next time.
    if (pieces.length > 0) hand(Buffer.concat(pieces));
    return { offset, tail: offset > 0 ? fingerprint(bytesAt(file, Math.max(0, offset - TAIL_BYTES), Math.min(TAIL_BYTES, offset))) : null };
  } finally {
    closeSync(file);
  }
}

// Which conversations hold some words: transcripts read newest first, for a few seconds at most.

import { open } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import { promptText } from "./timeline.js";

const CHUNK_BYTES = 1024 * 1024;
const AT_ONCE = 6;
const BUDGET_MS = 2500;
const LINE = 10;

const spokenText = (message) => {
  if (message.type === "user" && !message.isMeta && !message.isCompactSummary) return promptText(message.message);
  if (message.type !== "assistant") return "";
  return (message.message?.content ?? []).filter(({ type }) => type === "text").map(({ text }) => text).join("\n");
};

const spellings = (query) => {
  const lower = query.toLowerCase();
  return [...new Set([query, lower, query.toUpperCase(), lower[0].toUpperCase() + lower.slice(1)])]
    .map((text) => Buffer.from(JSON.stringify(text).slice(1, -1)));
};

function saidOn(line, query) {
  try {
    return spokenText(JSON.parse(line.toString("utf8"))).toLowerCase().includes(query);
  } catch {
    return false;
  }
}

/** Only the lines that hold the words are parsed: they may well be in a tool's output. */
function linesSay(block, needles, query) {
  for (const needle of needles) {
    for (let at = block.indexOf(needle); at !== -1;) {
      const start = block.lastIndexOf(LINE, at) + 1;
      const end = block.indexOf(LINE, at);
      const stop = end === -1 ? block.length : end;
      if (saidOn(block.subarray(start, stop), query)) return true;
      at = block.indexOf(needle, stop);
    }
  }
  return false;
}

async function transcriptSays(path, needles, query, isOver) {
  const file = await open(path, "r");
  try {
    let rest = Buffer.alloc(0);
    for (let position = 0; !isOver();) {
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(CHUNK_BYTES), 0, CHUNK_BYTES, position);
      if (bytesRead === 0) return linesSay(rest, needles, query);
      position += bytesRead;
      const chunk = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
      const lastLine = chunk.lastIndexOf(LINE) + 1;
      if (linesSay(chunk.subarray(0, lastLine), needles, query)) return true;
      rest = chunk.subarray(lastLine);
      await setImmediate();
    }
    return false;
  } finally {
    await file.close();
  }
}

/** transcripts: [{ id, path }], newest first → the ids of those that hold `query`, `limit` at most. */
export async function searchTranscripts(transcripts, query, limit) {
  const found = new Set();
  const queue = [...transcripts];
  const needles = spellings(query);
  const until = Date.now() + BUDGET_MS;
  const isOver = () => found.size >= limit || Date.now() > until;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length > 0 && !isOver()) {
      const { id, path } = queue.shift();
      if (await transcriptSays(path, needles, query.toLowerCase(), isOver).catch(() => false)) found.add(id);
    }
  }));
  return found;
}

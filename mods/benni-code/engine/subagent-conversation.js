// A sub-agent's own conversation: Claude Code keeps it beside the session's transcript, one file per agent,
// with the tool call that started it in a small file of facts.

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Timeline } from "./timeline.js";
import { readTranscript } from "./sessions.js";

const KEPT = 8;
const FACTS_FILE = /^agent-[\w-]+\.meta\.json$/;

async function transcriptOf(sessionPath, toolUseId) {
  const folder = join(sessionPath.replace(/\.jsonl$/, ""), "subagents");
  const names = (await readdir(folder).catch(() => [])).filter((name) => FACTS_FILE.test(name));
  for (const name of names) {
    const facts = await readFile(join(folder, name), "utf8").then(JSON.parse).catch(() => ({}));
    if (facts.toolUseId === toolUseId) return join(folder, name.replace(/\.meta\.json$/, ".jsonl"));
  }
  return null;
}

/** Follows sub-agents by their id, the tool call that started them; reads only what each file gained. */
export class SubagentConversations {
  byKey = new Map();

  async read(sessionPath, subagent) {
    const key = `${sessionPath}\n${subagent}`;
    const known = this.byKey.get(key) ?? { timeline: new Timeline(), offset: 0, path: sessionPath && await transcriptOf(sessionPath, subagent) };
    if (!known.path) return [];
    this.byKey.delete(key);
    this.byKey.set(key, known);
    if (this.byKey.size > KEPT) this.byKey.delete(this.byKey.keys().next().value);
    known.reading = (known.reading ?? Promise.resolve()).then(() => this.readOn(known));
    await known.reading;
    return [...known.timeline.items.values()];
  }

  async readOn(known) {
    const size = (await stat(known.path).catch(() => null))?.size ?? 0;
    if (size < known.offset) Object.assign(known, { timeline: new Timeline(), offset: 0 });
    if (size > known.offset) known.offset = await readTranscript(known.path, known.offset, (line) => known.timeline.apply({ ...line, isSidechain: false }));
  }
}

// Every Claude Code session on this machine, from the first and last bytes of its transcript.

import { open, readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { homedir } from "node:os";
import { setImmediate } from "node:timers/promises";
import { promptText } from "./timeline.js";
import { readJson, statePath, writeJson } from "./files.js";

const EDGE_BYTES = 128 * 1024;
const READ_AT_ONCE = 24;
const CHUNK_BYTES = 1024 * 1024;
const STRETCH_MS = 25;
const SAVE_EVERY_MS = 20000;
const INDEX_VERSION = 1;
const INDEX_FILE = statePath("sessions-index.json");
const SESSION_FILE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jsonl$/;

export async function configDirs(home = homedir()) {
  const names = (await readdir(home)).filter((name) => name === ".claude" || name.startsWith(".claude-"));
  const dirs = await Promise.all(names.map(async (name) => {
    const dir = join(home, name);
    return (await stat(join(dir, "projects")).catch(() => null))?.isDirectory() ? dir : null;
  }));
  return dirs.filter(Boolean);
}

function parsedLines(text, { cutStart, cutEnd }) {
  const lines = text.split("\n");
  if (cutStart) lines.shift();
  if (cutEnd) lines.pop();
  return lines.flatMap((line) => {
    if (!line) return [];
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

async function edgesOf(path, size) {
  const file = await open(path, "r");
  try {
    const part = async (start, length) => (await file.read(Buffer.alloc(length), 0, length, start)).buffer.toString("utf8");
    if (size <= EDGE_BYTES * 2) {
      const lines = parsedLines(await part(0, size), { cutStart: false, cutEnd: false });
      return { first: lines, last: lines };
    }
    return {
      first: parsedLines(await part(0, EDGE_BYTES), { cutStart: false, cutEnd: true }),
      last: parsedLines(await part(size - EDGE_BYTES, EDGE_BYTES), { cutStart: true, cutEnd: false }),
    };
  } finally {
    await file.close();
  }
}

const lastOf = (lines, pick) => {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const value = pick(lines[index]);
    if (value) return value;
  }
  return null;
};

const typed = (line) => (line.type === "user" && !line.isMeta && !line.isSidechain && !line.isCompactSummary ? promptText(line.message) : "");

export function sessionFacts({ first, last }) {
  const prompt = first.map(typed).find(Boolean) ?? lastOf(last, (line) => line.type === "last-prompt" && line.lastPrompt);
  const spoken = (line) => (line.type === "user" || line.type === "assistant") && line.timestamp;
  const cwd = first.find((line) => line.cwd)?.cwd ?? lastOf(last, (line) => line.cwd);
  if (!prompt || !cwd) return null;
  const everywhere = first === last ? first : [...first, ...last];
  const title = lastOf(everywhere, (line) => line.type === "custom-title" && line.customTitle)
    ?? lastOf(everywhere, (line) => line.type === "ai-title" && line.aiTitle)
    ?? prompt.replace(/\s+/g, " ").trim().slice(0, 90);
  return {
    title,
    folder: cwd,
    branch: lastOf(last, (line) => line.gitBranch),
    model: lastOf(last, (line) => line.type === "assistant" && line.message?.model !== "<synthetic>" && line.message?.model),
    effort: lastOf(last, (line) => line.type === "assistant" && line.effort),
    runtimeMode: lastOf(last, (line) => line.permissionMode),
    createdAt: first.find(spoken)?.timestamp ?? null,
    updatedAt: lastOf(last, spoken),
  };
}

async function transcriptFiles(dirs) {
  const folders = (await Promise.all(dirs.map(async (configDir) => {
    const root = join(configDir, "projects");
    return (await readdir(root)).map((name) => ({ configDir, folder: join(root, name) }));
  }))).flat();
  const files = await Promise.all(folders.map(async ({ configDir, folder }) => {
    const names = await readdir(folder).catch(() => []);
    return names.filter((name) => SESSION_FILE.test(name)).map((name) => ({ configDir, path: join(folder, name), id: basename(name, ".jsonl") }));
  }));
  return files.flat();
}

async function eachAtOnce(list, limit, work) {
  const queue = [...list];
  await Promise.all(Array.from({ length: limit }, async () => {
    while (queue.length > 0) await work(queue.shift());
  }));
}

export class SessionIndex {
  constructor(dirs) {
    this.dirs = dirs;
    this.byId = new Map();
    this.files = null;
    this.savedAt = 0;
  }

  /** What the last engine knew, at once. */
  async load() {
    const saved = await readJson(INDEX_FILE, null).catch(() => null);
    this.files = new Map(saved?.version === INDEX_VERSION ? saved.files : []);
    this.rebuild();
  }

  /** Reads again the transcripts that changed; true when anything did. */
  async refresh() {
    if (!this.files) await this.load();
    const found = await transcriptFiles(this.dirs);
    const read = [];
    await eachAtOnce(found, READ_AT_ONCE, async (file) => read.push(await this.readFile(file)));
    const present = new Set(found.map(({ path }) => path));
    const gone = [...this.files.keys()].filter((path) => !present.has(path));
    for (const path of gone) this.files.delete(path);
    return this.changed(gone.length > 0 || read.some(Boolean));
  }

  /** The same for transcripts named by a file watcher: anything else among `paths` is ignored. */
  async refreshFiles(paths) {
    const files = paths.map((path) => transcriptAt(this.dirs, path)).filter(Boolean);
    const read = await Promise.all(files.map((file) => this.readFile(file)));
    return this.changed(read.some(Boolean));
  }

  async readFile({ path, id, configDir }) {
    const info = await stat(path).catch(() => null);
    if (!info) return this.files.delete(path);
    const known = this.files.get(path);
    if (known?.size === info.size && known.mtime === info.mtimeMs) return false;
    const facts = info.size > 0 ? sessionFacts(await edgesOf(path, info.size)) : null;
    this.files.set(path, { id, configDir, size: info.size, mtime: info.mtimeMs, facts });
    return true;
  }

  async changed(changed) {
    if (!changed) return false;
    this.rebuild();
    this.unsaved = true;
    if (Date.now() - this.savedAt > SAVE_EVERY_MS) await this.save();
    return true;
  }

  async save() {
    if (!this.unsaved) return;
    this.unsaved = false;
    this.savedAt = Date.now();
    await writeJson(INDEX_FILE, { version: INDEX_VERSION, files: [...this.files] });
  }

  rebuild() {
    this.byId = new Map();
    for (const [path, { id, configDir, mtime, facts }] of this.files) {
      if (facts && !(this.byId.get(id)?.mtime > mtime)) this.byId.set(id, { id, path, configDir, mtime, ...facts });
    }
  }
}

function transcriptAt(dirs, path) {
  const configDir = dirs.find((dir) => path.startsWith(`${join(dir, "projects")}/`));
  const [folder, name, deeper] = configDir ? path.slice(join(configDir, "projects").length + 1).split("/") : [];
  return folder && name && !deeper && SESSION_FILE.test(name) ? { configDir, path, id: basename(name, ".jsonl") } : null;
}

/** The transcript of a session the index may not have read yet. */
export async function findTranscript(configDir, id) {
  const root = join(configDir, "projects");
  const found = await Promise.all((await readdir(root).catch(() => [])).map(async (folder) => {
    const path = join(root, folder, `${id}.jsonl`);
    return (await stat(path).catch(() => null))?.size > 0 ? path : null;
  }));
  return found.find(Boolean) ?? null;
}

/**
 * Applies each whole line of a transcript from byte `from`, and answers where it stopped: the end of
 * the last whole line. Leaves the event loop free every few milliseconds, however long the file is.
 */
export async function readTranscript(path, from, apply) {
  const file = await open(path, "r");
  try {
    let position = from;
    let pending = [];
    let stretch = performance.now();
    for (;;) {
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(CHUNK_BYTES), 0, CHUNK_BYTES, position + pending.reduce((size, part) => size + part.length, 0));
      if (bytesRead === 0) return position;
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
        const line = pending.length > 0 ? Buffer.concat([...pending, chunk.subarray(start, end)]) : chunk.subarray(start, end);
        pending = [];
        position += line.length + 1;
        start = end + 1;
        applyLine(line, apply);
        if (performance.now() - stretch > STRETCH_MS) {
          await setImmediate();
          stretch = performance.now();
        }
      }
      if (start < chunk.length) pending.push(chunk.subarray(start));
    }
  } finally {
    await file.close();
  }
}

const SHOWN_TYPES = new Set(["user", "assistant", "system", "attachment", "cost-state"]);
const LONGEST_TYPE = 64;

/** Claude's copies of its own requests weigh more than the conversation: they say so first, unlike it. */
function mayBeShown(line) {
  const first = /^\{"type":"([^"]+)"/.exec(line.subarray(0, LONGEST_TYPE).toString("latin1"))?.[1];
  return !first || SHOWN_TYPES.has(first);
}

function applyLine(line, apply) {
  if (line.length === 0 || !mayBeShown(line)) return;
  let message;
  try {
    message = JSON.parse(line.toString("utf8"));
  } catch {
    return;
  }
  apply(message);
}

const ACTIVITIES = { busy: "working", waiting: "waiting" };

/** Sessions a running Claude Code holds open: { sessionId, pid, activity, since, terminal }. */
export async function openSessions(dirs, processes) {
  return (await processes.open(dirs)).map(({ sessionId, pid, status, statusUpdatedAt, startedAt, terminal }) => ({
    sessionId, pid, terminal, activity: ACTIVITIES[status] ?? "idle", since: new Date(statusUpdatedAt ?? startedAt ?? Date.now()).toISOString(),
  }));
}

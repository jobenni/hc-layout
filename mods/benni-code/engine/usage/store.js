// What every transcript says was used, kept between runs: only new bytes are read again.
// A transcript Claude Code cleaned up keeps its figures here.

import { readdirSync, statSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { readJson, writeJson } from "../files.js";
import { readNewLines, sameMessage, usageOfLine } from "./transcript.js";
import { distinctMessages } from "./totals.js";

const VERSION = 1;
const KEPT_MS = 400 * 24 * 60 * 60 * 1000;
const SAVE_AFTER_BYTES = 16 * 1024 * 1024;
const SAVE_AFTER_MS = 6 * 60 * 60 * 1000;
const PROGRESS_EVERY_BYTES = 64 * 1024 * 1024;
const COLUMNS = ["id", "at", "model", "calls", "input", "cacheRead", "cacheWrite", "cacheWrite1h", "output", "thinking", "fast", "usOnly"];

const rowOf = (message) => COLUMNS.map((column) => (typeof message[column] === "boolean" ? Number(message[column]) : message[column]));
const messageOf = (row) => {
  const message = Object.fromEntries(COLUMNS.map((column, index) => [column, row[index]]));
  return { ...message, fast: message.fast === 1, usOnly: message.usOnly === 1 };
};

const nextTurn = () => new Promise((resolve) => { setImmediate(resolve); });

/** <config>/projects/<folder>/<session>.jsonl, or <session>/subagents/… for what that session started. */
function transcriptsOf(configDir) {
  const root = join(configDir, "projects");
  let entries;
  try {
    entries = readdirSync(root, { recursive: true, withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return entries.filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl")).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    const [, session, ...below] = path.slice(root.length + 1).split(sep);
    return { path, configDir, thread: basename(session ?? entry.name, ".jsonl"), isMain: below.length === 0 };
  });
}

function statOrNull(path) {
  try {
    return statSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export class UsageStore {
  constructor({ dirs, file, now = Date.now }) {
    Object.assign(this, { dirs, file, now, files: new Map(), entries: null, reading: null, readAt: null, unsavedBytes: 0, savedAt: now() });
  }

  async load() {
    const saved = await readJson(this.file, null).catch(() => null);
    if (saved?.version !== VERSION) return;
    for (const { rows, ...file } of saved.files) this.files.set(file.path, { ...file, messages: new Map(rows.map((row) => [row[0], messageOf(row)])) });
  }

  /** Does nothing when the file already says it all. */
  async save() {
    if (this.unsavedBytes === 0) return;
    const oldest = this.now() - KEPT_MS;
    const files = [...this.files.values()].map(({ messages, ...file }) => ({ ...file, rows: [...messages.values()].filter(({ at }) => at > oldest).map(rowOf) }));
    await writeJson(this.file, { version: VERSION, files });
    this.unsavedBytes = 0;
    this.savedAt = this.now();
  }

  /** Reads what the transcripts gained; true when a figure may have changed. */
  async refresh() {
    const changed = this.dirs.flatMap(transcriptsOf).flatMap((transcript) => {
      const info = statOrNull(transcript.path);
      if (!info) return [];
      const known = this.files.get(transcript.path);
      if (known?.size === info.size && known.mtime === info.mtimeMs) return [];
      return [{ transcript, size: info.size, mtime: info.mtimeMs, born: info.birthtimeMs, newBytes: Math.max(0, info.size - (known?.offset ?? 0)) }];
    });
    this.reading = { readBytes: 0, totalBytes: changed.reduce((total, { newBytes }) => total + newBytes, 0) };
    let sinceTurn = 0;
    for (const { transcript, size, mtime, born, newBytes } of changed) {
      this.readFile(transcript, { size, mtime, born });
      this.reading.readBytes += newBytes;
      sinceTurn += newBytes;
      if (sinceTurn > PROGRESS_EVERY_BYTES) { sinceTurn = 0; await nextTurn(); }
    }
    this.unsavedBytes += this.reading.totalBytes;
    this.reading = null;
    this.readAt = this.now();
    if (this.unsavedBytes > SAVE_AFTER_BYTES || this.now() - this.savedAt > SAVE_AFTER_MS) await this.save();
    return changed.length > 0;
  }

  readFile(transcript, { size, mtime, born }) {
    const file = this.files.get(transcript.path) ?? { ...transcript, born, folder: null, offset: 0, tail: null, messages: new Map() };
    let progress;
    try {
      progress = readNewLines(transcript.path, file, {
        onRestart: () => file.messages.clear(),
        onLine: (line) => {
          file.folder ??= line.cwd ?? null;
          for (const message of usageOfLine(line)) {
            const known = file.messages.get(message.id);
            file.messages.set(message.id, known ? sameMessage(known, message) : message);
          }
        },
      });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    this.files.set(transcript.path, Object.assign(file, progress, { size, mtime }));
    this.entries = null;
  }

  distinct() {
    this.entries ??= distinctMessages([...this.files.values()]);
    return this.entries;
  }
}

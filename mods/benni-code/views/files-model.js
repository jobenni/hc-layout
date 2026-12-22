// What the Files view works out without asking Herdr: rows of the tree, results, tables, and what a save writes.

/** @typedef {import("../engine/protocol/files.d.ts").FileEntry} FileEntry */

/** Rows of the lazy tree: { entry, depth, isOpen, isLoading }. `listed` maps a folder's path to its entries. */
export function fileRows(listed, open, path = "", depth = 0) {
  const rows = [];
  for (const entry of listed.get(path) ?? []) {
    const isOpen = entry.kind === "directory" && open.has(entry.path);
    rows.push({ entry, depth, isOpen, isLoading: isOpen && !listed.has(entry.path) });
    if (isOpen) rows.push(...fileRows(listed, open, entry.path, depth + 1));
  }
  return rows;
}

/** "a/b/c.js" → ["", "a", "a/b"]: the folders to open to see it. */
export function foldersAbove(path) {
  const parts = path.split("/").slice(0, -1);
  return ["", ...parts.map((_part, index) => parts.slice(0, index + 1).join("/"))];
}

/** Text as pieces, those at `positions` marked: what a fuzzy search matched. `from` is where `text` starts in the path. */
export function markedPieces(text, positions, from = 0) {
  const at = new Set(positions);
  const pieces = [];
  for (let index = 0; index < text.length; index += 1) {
    const isMatch = at.has(from + index);
    const last = pieces.at(-1);
    if (last?.isMatch === isMatch) last.text += text[index];
    else pieces.push({ text: text[index], isMatch });
  }
  return pieces;
}

const BEFORE_MATCH = 24;

/** Results of a content search: a title per file, then its lines, cut so that the first match shows. */
export function searchRows(matches, folded = new Set()) {
  const byPath = new Map();
  for (const match of matches) byPath.set(match.path, [...(byPath.get(match.path) ?? []), match]);
  return [...byPath].flatMap(([path, lines]) => [
    { kind: "file", path, count: lines.length, isOpen: !folded.has(path) },
    ...(folded.has(path) ? [] : lines.map((match) => {
      const indent = match.text.length - match.text.trimStart().length;
      const first = match.ranges[0]?.start ?? 0;
      const from = Math.max(indent, first > BEFORE_MATCH * 2 ? first - BEFORE_MATCH : 0);
      const positions = match.ranges.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, index) => start + index));
      return { kind: "line", path, line: match.line, pieces: [...(from > indent ? [{ text: "…", isMatch: false }] : []), ...markedPieces(match.text.slice(from), positions, from)] };
    })),
  ]);
}


const DELIMITERS = [",", ";", "\t", "|"];

function delimiterOf(text) {
  const [firstLine] = text.split("\n", 1);
  const counts = DELIMITERS.map((delimiter) => firstLine.split(delimiter).length);
  return DELIMITERS[counts.indexOf(Math.max(...counts))];
}

const TABLE_ROWS_MAX = 20000;

/** CSV or TSV as rows of cells, quotes and line breaks inside quotes respected. */
export function parseTable(text, delimiter = delimiterOf(text)) {
  const rows = [];
  let row = [];
  let cell = "";
  let isQuoted = false;
  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => { endCell(); if (row.length > 1 || row[0] !== "") rows.push(row); row = []; };
  for (let index = text.charCodeAt(0) === 0xfeff ? 1 : 0; index < text.length && rows.length < TABLE_ROWS_MAX; index += 1) {
    const character = text[index];
    if (isQuoted) {
      if (character !== '"') cell += character;
      else if (text[index + 1] === '"') { cell += '"'; index += 1; }
      else isQuoted = false;
    } else if (character === '"' && cell === "") isQuoted = true;
    else if (character === delimiter) endCell();
    else if (character === "\n") endRow();
    else if (character !== "\r") cell += character;
  }
  if (cell !== "" || row.length > 0) endRow();
  const width = Math.max(0, ...rows.map((cells) => cells.length));
  return rows.map((cells) => (cells.length === width ? cells : [...cells, ...Array(width - cells.length).fill("")]));
}

const CELL_CHARACTER = 7;
/** The width of each column, from its longest cell among the first rows. */
export function columnWidths(rows, { least = 56, most = 320, looked = 200 } = {}) {
  const sample = rows.slice(0, looked);
  return (rows[0] ?? []).map((_cell, column) => Math.min(most, Math.max(least, 24 + CELL_CHARACTER * Math.max(...sample.map((row) => row[column].length)))));
}

/** The editor counts lines with \n only: a file written with \r\n everywhere gets them back. */
export function textToSave(edited, original) {
  const isWindows = original.includes("\r\n") && !/(^|[^\r])\n/.test(original);
  return isWindows ? edited.replace(/\r?\n/g, "\r\n") : edited;
}

/** The whole lines a selection touches: { start, end, code }, counted from 1. */
export function selectedLines(text, range) {
  const from = Math.min(range.start, range.end);
  const to = Math.max(range.start, range.end);
  const start = text.slice(0, from).split("\n").length;
  // A selection that stops right after a line break does not take the next line.
  const end = Math.max(start, text.slice(0, to > from && text[to - 1] === "\n" ? to - 1 : to).split("\n").length);
  return { start, end, code: text.split("\n").slice(start - 1, end).join("\n") };
}

/** Where line number `line` starts in `text`. */
export function startOfLine(text, line) {
  let at = 0;
  for (let count = 1; count < line; count += 1) {
    const next = text.indexOf("\n", at);
    if (next < 0) return at;
    at = next + 1;
  }
  return at;
}

export function readableSize(bytes) {
  if (bytes < 1000) return `${bytes} o`;
  const units = ["ko", "Mo", "Go"];
  let size = bytes / 1000;
  let unit = 0;
  while (size >= 1000 && unit < units.length - 1) { size /= 1000; unit += 1; }
  return `${size >= 100 ? Math.round(size) : String(Math.round(size * 10) / 10).replace(".", ",")} ${units[unit]}`;
}

/** What one part of a very large text holds, and how many parts it makes. */
export const PART_BYTES = 512 * 1024;
export const partsOf = (size) => Math.max(1, Math.ceil(size / PART_BYTES));

/** `path` as the engine writes it: relative when it is in `folder`. */
export const pathIn = (folder, path) => (path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : path);

/** The folders of `path`, each with the path that opens it; the thread's own folder first, as "". */
export function crumbsOf(path, root) {
  if (path.startsWith("/")) return [];
  const parts = path.split("/").slice(0, -1);
  return [{ name: root, path: "" }, ...parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join("/") }))];
}

// Files found by name (the picker, the composer's @) and by content (ripgrep).

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "../run.js";

const NAMES_FRESH_MS = 5000;
const FOLDERS_REMEMBERED = 8;
const EVERY_PROJECT_FILE = ["--hidden", "--no-require-git", "--glob", "!.git"];
const MATCHES_PER_FILE = 100;
const LINE_MAX = 512;
const LINE_CONTEXT = 100;
const SEARCH_TIMEOUT_MS = 30000;

// Same length as the text it folds, so a match's position is also its position in the text.
const foldUnit = (unit) => (unit <= "\x7f" ? unit : unit.normalize("NFD")[0]).toLowerCase()[0];
const fold = (text) => (/^[\x00-\x7f]*$/.test(text) ? text.toLowerCase() : Array.from({ length: text.length }, (_, index) => foldUnit(text[index])).join(""));

const candidateOf = (path, kind) => {
  const folded = fold(path.normalize("NFC"));
  return { path, kind, folded, nameStart: folded.lastIndexOf("/") + 1 };
};

const spanOf = (start, length) => Array.from({ length }, (_, index) => start + index);

function subsequence(text, word, from) {
  const positions = [];
  for (let index = from - 1, at = 0; at < word.length; at += 1) {
    index = text.indexOf(word[at], index + 1);
    if (index < 0) return null;
    positions.push(index);
  }
  return positions;
}

/** Lower is better: the whole name, its start, a word in it, anywhere in it, in the path, then letters in order. */
function rankWord({ folded, nameStart }, word) {
  const name = folded.slice(nameStart);
  if (name === word) return { rank: 0, positions: spanOf(nameStart, word.length) };
  if (name.startsWith(word)) return { rank: 1, positions: spanOf(nameStart, word.length) };
  const inName = name.indexOf(word);
  if (inName > 0) return { rank: /[-_. ]/.test(name[inName - 1]) ? 2 : 3, positions: spanOf(nameStart + inName, word.length) };
  const inPath = folded.indexOf(word);
  if (inPath >= 0) return { rank: 4, positions: spanOf(inPath, word.length) };
  const lettersInName = subsequence(folded, word, nameStart);
  if (lettersInName) return { rank: 5 + (lettersInName.at(-1) - lettersInName[0]) / 1000, positions: lettersInName };
  const lettersInPath = subsequence(folded, word, 0);
  return lettersInPath && { rank: 7 + (lettersInPath.at(-1) - lettersInPath[0]) / 1000, positions: lettersInPath };
}

export function rankPaths(candidates, query, limit) {
  const words = fold(query.normalize("NFC")).split(/\s+/).filter(Boolean);
  const ranked = [];
  for (const candidate of candidates) {
    const matches = words.map((word) => rankWord(candidate, word));
    if (matches.some((match) => !match)) continue;
    ranked.push({ candidate, rank: matches.reduce((sum, match) => sum + match.rank, 0), positions: matches.flatMap((match) => match.positions) });
  }
  const depth = ({ candidate }) => candidate.path.split("/").length;
  ranked.sort((a, b) => a.rank - b.rank || depth(a) - depth(b) || a.candidate.path.length - b.candidate.path.length || (a.candidate.path < b.candidate.path ? -1 : 1));
  return {
    entries: ranked.slice(0, limit).map(({ candidate, positions }) => ({ path: candidate.path, kind: candidate.kind, matched: [...new Set(positions)].sort((a, b) => a - b) })),
    truncated: ranked.length > limit,
  };
}

const knownNames = new Map();

async function readNames(folder) {
  const files = (await run("rg", ["--files", "--null", ...EVERY_PROJECT_FILE], { cwd: folder, okCodes: [0, 1, 2] })).split("\0").filter(Boolean);
  const directories = new Set();
  for (const file of files) {
    for (let end = file.lastIndexOf("/"); end > 0 && !directories.has(file.slice(0, end)); end = file.lastIndexOf("/", end - 1)) directories.add(file.slice(0, end));
  }
  return { files: files.map((path) => candidateOf(path, "file")), directories: [...directories].map((path) => candidateOf(path, "directory")) };
}

function namesOf(folder) {
  const root = resolve(folder);
  const known = knownNames.get(root);
  if (known && Date.now() - known.readAt < NAMES_FRESH_MS) return known.names;
  const names = readNames(root);
  knownNames.delete(root);
  knownNames.set(root, { readAt: Date.now(), names });
  names.catch(() => knownNames.delete(root));
  if (knownNames.size > FOLDERS_REMEMBERED) knownNames.delete(knownNames.keys().next().value);
  return names;
}

export async function findFiles(folder, { query, limit = 200 }) {
  return rankPaths((await namesOf(folder)).files, query, limit);
}

async function browse(folder, typed, limit) {
  const cut = typed.lastIndexOf("/") + 1;
  const shownFolder = typed.slice(0, cut);
  const directory = resolve(folder, shownFolder.replace(/^~(?=\/)/, homedir()));
  const start = fold(typed.slice(cut));
  const names = (await readdir(directory).catch(() => [])).filter((name) => fold(name).startsWith(start) && (start.startsWith(".") || !name.startsWith("."))).sort();
  const entries = await Promise.all(names.slice(0, limit).map(async (name) => ({
    path: shownFolder + name,
    kind: (await stat(join(directory, name)).catch(() => null))?.isDirectory() ? "directory" : "file",
    matched: spanOf(cut, start.length),
  })));
  return { entries, truncated: names.length > limit };
}

/** What the composer offers after "@": the project's files and folders, or the disk for /, ~/ and ../ */
export async function completeMention(folder, { query, limit = 50 }) {
  if (/^(~?\/|\.\.\/)/.test(query)) return browse(folder, query, limit);
  const { files, directories } = await namesOf(folder);
  const typed = query.replace(/^\.\//, "");
  if (typed) return rankPaths([...directories, ...files], typed, limit);
  const atTheTop = [...directories, ...files].filter(({ path }) => !path.includes("/"));
  const directoriesFirst = atTheTop.sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
  return { entries: directoriesFirst.slice(0, limit).map(({ path, kind }) => ({ path, kind, matched: [] })), truncated: atTheTop.length > limit };
}

const bytesOf = ({ text, bytes }) => (text === undefined ? Buffer.from(bytes, "base64") : Buffer.from(text));

function matchedLine({ path, lines, line_number: line, submatches }) {
  const bytes = bytesOf(lines);
  const position = (offset) => bytes.subarray(0, offset).toString("utf8").length;
  const whole = bytes.toString("utf8").replace(/\r?\n$/, "");
  const ranges = submatches.map(({ start, end }) => ({ start: position(start), end: position(end) }));
  const from = whole.length <= LINE_MAX ? 0 : Math.max(0, (ranges[0]?.start ?? 0) - LINE_CONTEXT);
  const text = whole.slice(from, from + LINE_MAX).toWellFormed();
  return {
    path: bytesOf(path).toString("utf8").replace(/^\.\//, ""), line, text,
    ranges: ranges.map(({ start, end }) => ({ start: start - from, end: Math.min(end - from, text.length) })).filter(({ start, end }) => start < end),
  };
}

function ripgrep(folder, args, limit) {
  return new Promise((done, failed) => {
    const child = spawn("rg", args, { cwd: folder, stdio: ["ignore", "pipe", "pipe"] });
    const matches = [];
    const perFile = new Map();
    let truncated = false;
    let stderr = "";
    const stopEarly = () => { truncated = true; child.kill(); };
    const timeout = setTimeout(stopEarly, SEARCH_TIMEOUT_MS);
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr = (stderr + chunk).slice(0, 4000); });
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (json) => {
      if (matches.length >= limit) return stopEarly();
      const event = JSON.parse(json);
      if (event.type !== "match") return;
      const match = matchedLine(event.data);
      matches.push(match);
      perFile.set(match.path, (perFile.get(match.path) ?? 0) + 1);
      if (perFile.get(match.path) === MATCHES_PER_FILE) truncated = true;
    });
    const exited = new Promise((resolveExit) => { child.on("close", resolveExit); });
    child.on("error", (error) => { clearTimeout(timeout); failed(error.code === "ENOENT" ? new Error("La recherche a besoin de ripgrep (rg), introuvable") : error); });
    lines.on("close", async () => {
      const code = await exited;
      clearTimeout(timeout);
      if (code === 2 && matches.length === 0) return failed(new Error(stderr.trim()));
      done({ matches: matches.sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1)), truncated });
    });
  });
}

/** An invalid regular expression is searched as plain text, and `regexError` says so. */
export async function searchContents(folder, { query, caseSensitive = false, wholeWord = false, regex = false, limit = 500 }) {
  if (!query) return { matches: [], truncated: false, regexError: null };
  const search = (asRegex) => ripgrep(folder, [
    "--json", ...EVERY_PROJECT_FILE, "--max-filesize", "10M", "--max-count", String(MATCHES_PER_FILE),
    caseSensitive ? "--case-sensitive" : "--ignore-case", ...(wholeWord ? ["--word-regexp"] : []), ...(asRegex ? [] : ["--fixed-strings"]),
    "--regexp", query, "./",
  ], limit);
  try {
    return { ...await search(regex), regexError: null };
  } catch (error) {
    if (!regex || !/regex/i.test(error.message)) throw error;
    return { ...await search(false), regexError: error.message.split("\n").at(-1).replace(/^error: /, "") };
  }
}


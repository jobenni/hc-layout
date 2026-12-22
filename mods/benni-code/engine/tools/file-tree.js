// One folder of a project at a time, with what git says of each entry.

import { readdir, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { run } from "../run.js";
import { parseStatus } from "../git.js";

const ENTRIES_MAX = 5000;
const NEVER_SHOWN = new Set([".git", ".DS_Store"]);
const byName = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });

export function pathInside(root, path) {
  const target = resolve(root, path);
  const fromRoot = relative(resolve(root), target);
  if (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) throw new Error(`« ${path} » sort du dossier du projet`);
  return target;
}

export function gitStateOf(code) {
  if (code === "??") return "untracked";
  if (code.includes("U") || code === "AA" || code === "DD") return "conflicted";
  if (code.includes("A")) return "added";
  if (/[RC]/.test(code)) return "renamed";
  return code.includes("D") ? "deleted" : "modified";
}

/** What the changes of a repository mean for the direct children of `prefix` ("" or "src/"). */
export function childStates(changes, prefix) {
  const inherited = changes.find(({ path }) => path.endsWith("/") && prefix.startsWith(path));
  const states = new Map();
  for (const { path, state } of changes) {
    if (!path.startsWith(prefix) || path === prefix) continue;
    const [child, ...deeper] = path.slice(prefix.length).split("/");
    const changedWhole = deeper.join("/") === "";
    const next = gitStateOf(state);
    if (changedWhole || next === "conflicted") states.set(child, next);
    else if (states.get(child) !== "conflicted") states.set(child, "modified");
  }
  return { of: (name) => (inherited ? gitStateOf(inherited.state) : states.get(name) ?? null) };
}

const NO_GIT = { stateOf: () => null, isIgnored: () => false };
// Written as "./name", a file called ":(top)" is not taken for a git pattern.
const asPlainPath = (name) => `./${name}`;

async function gitView(directory, names) {
  const prefix = await run("git", ["rev-parse", "--show-prefix"], { cwd: directory }).catch(() => null);
  if (prefix === null) return NO_GIT;
  const [status, ignored] = await Promise.all([
    run("git", ["status", "--porcelain=v2", "-z", "--untracked-files=normal", "--", "."], { cwd: directory }),
    names.length === 0 ? "" : run("git", ["check-ignore", "-z", "--stdin"], { cwd: directory, input: names.map(asPlainPath).join("\0"), okCodes: [0, 1] }),
  ]);
  const states = childStates(parseStatus(status).files, prefix.replace(/\n$/, ""));
  const ignoredPaths = new Set(ignored.split("\0"));
  return { stateOf: states.of, isIgnored: (name) => ignoredPaths.has(asPlainPath(name)) };
}

export async function listFolder(folder, path = "") {
  const directory = pathInside(folder, path);
  const listed = await readdir(directory, { withFileTypes: true }).catch((error) => { throw error.code === "ENOENT" ? new Error(`Le dossier « ${path || folder} » n'existe plus`) : error; });
  const found = listed.filter(({ name }) => !NEVER_SHOWN.has(name));
  const shown = found.sort((a, b) => byName.compare(a.name, b.name)).slice(0, ENTRIES_MAX);
  const git = await gitView(directory, shown.map(({ name }) => name));
  const entries = await Promise.all(shown.map(async (entry) => {
    const target = await stat(join(directory, entry.name)).catch(() => null);
    const isDirectory = target?.isDirectory() ?? false;
    return {
      name: entry.name,
      path: relative(resolve(folder), join(directory, entry.name)),
      kind: isDirectory ? "directory" : "file",
      link: entry.isSymbolicLink(),
      ignored: git.isIgnored(entry.name),
      git: git.stateOf(entry.name),
      size: target && !isDirectory ? target.size : null,
    };
  }));
  const directoriesFirst = (a, b) => Number(b.kind === "directory") - Number(a.kind === "directory");
  return { entries: entries.sort(directoriesFirst), truncated: found.length > shown.length };
}

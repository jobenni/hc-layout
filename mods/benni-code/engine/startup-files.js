// What Claude Code obeys or runs because it starts, or works, in a folder: which of a branch's changes touch it.
// The disk decides what a name means: macOS opens "claude.md", "CLAUDE.MD" or "ſettings.json" for the usual names.

import { readFile, readdir, realpath } from "node:fs/promises";
import { join, posix } from "node:path";
import { run } from "./run.js";

/** One spelling for all those this disk takes for the same: case, composed or not, "ſ" for "s", "ﬁ" for "fi". */
export const foldedPath = (path) => path.normalize("NFD").toUpperCase().toLowerCase().normalize("NFD");

const INSTRUCTIONS = new Set(["claude.md", "claude.local.md", "agents.md"]);
const FOLDERS = new Set([".claude", ".claude-plugin"]);
const ROOT_FILES = new Set([".mcp.json", ".lsp.json", ".worktreeinclude"]);
const SYMLINK_MODE = "120000";
const IMPORTS_DEEP = 5;
const IMPORT = /(?:^|\s)@((?:\\ |[^\s`])+)/g;

/** Folded names, of files at the top of a checkout or in a folder of it. */
const IGNORED_AT_TOP = [...FOLDERS, ...INSTRUCTIONS, ".mcp.json", ".lsp.json"].map((name) => `:(icase)${name}`);
/** Claude keeps worktrees there: folders of their own, each judged when a Claude starts in it. */
const KEPT_WORKTREES = ".claude/worktrees/";

const isReadAtStart = (folded) => {
  const parts = folded.split("/");
  return parts.some((part) => FOLDERS.has(part)) || INSTRUCTIONS.has(parts.at(-1)) || ROOT_FILES.has(folded);
};

const git = (folder, args, options) => run("git", args, { cwd: folder, ...options });

async function filesOf(folder, commit) {
  const lines = (await git(folder, ["ls-tree", "-r", "-z", commit])).split("\0").filter(Boolean);
  return new Map(lines.map((line) => {
    const [facts, path] = [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)];
    const [mode, type, hash] = facts.split(" ");
    return [foldedPath(path), { path, hash, isLink: mode === SYMLINK_MODE, isFile: type === "blob" }];
  }));
}

const targetOf = (from, to) => foldedPath(posix.normalize(posix.join(posix.dirname(from), to)));

/** The paths a text imports with `@`, as written; some only look like one. */
export const importedNames = (text) => [...text.matchAll(IMPORT)].map(([, name]) => name.replaceAll("\\ ", " "))
  // A sentence may end right after the name.
  .flatMap((name) => [name, name.replace(/[.,;:!?)]+$/, "")]);

const importsOf = ({ path }, text) => importedNames(text).filter((name) => !/^[~/]/.test(name)).map((name) => targetOf(path, name));

/** The files that what Claude reads at start leads to: links, `@` imports, and paths its settings name. */
async function reachedFrom(folder, files, changed) {
  const textOf = (file) => git(folder, ["cat-file", "blob", file.hash]);
  const reached = new Set();
  let next = [...files].filter(([folded, { isFile }]) => isFile && isReadAtStart(folded)).map(([folded]) => folded);
  const seen = new Set(next);
  for (let depth = 0; depth < IMPORTS_DEEP && next.length > 0; depth += 1) {
    const found = [];
    for (const folded of next) {
      const file = files.get(folded);
      if (!file?.isFile) continue;
      const isText = file.isLink || /\.(md|json)$/.test(folded);
      if (!isText) continue;
      const text = await textOf(file);
      if (file.isLink) {
        const target = targetOf(file.path, text);
        found.push(target, ...[...files.keys()].filter((path) => path.startsWith(`${target}/`)));
      } else if (folded.endsWith(".md")) found.push(...importsOf(file, text));
      else {
        const named = foldedPath(text.replaceAll("\\/", "/"));
        found.push(...changed.filter((path) => named.includes(path)));
      }
    }
    next = found.filter((path) => !seen.has(path));
    next.forEach((path) => { seen.add(path); reached.add(path); });
  }
  return reached;
}

/**
 * Paths `commit` changes since it left `base`, among what Claude reads or runs at start, spelled as in the branch.
 * uncommitted: paths that changed since that commit, judged the same way.
 */
export async function startupChanges(folder, base, commit, uncommitted = []) {
  const left = (await git(folder, ["merge-base", base, commit]).catch(() => base)).trim();
  // Without renames, or a settings file moved away would only show under its new name.
  const committed = (await git(folder, ["diff", "--name-only", "--no-renames", "-z", left, commit])).split("\0").filter(Boolean);
  const paths = [...new Set([...committed, ...uncommitted])];
  const changed = paths.map(foldedPath);
  const reached = await reachedFrom(folder, await filesOf(folder, commit), changed);
  return paths.filter((_, index) => isReadAtStart(changed[index]) || reached.has(changed[index]));
}

/** Changed, new, or ignored by git though Claude reads them. */
async function uncommittedPaths(worktree) {
  const [status, ignored] = await Promise.all([
    git(worktree, ["status", "--porcelain", "--no-renames", "--untracked-files=all", "-z"]),
    git(worktree, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ...IGNORED_AT_TOP]),
  ]);
  return [...status.split("\0").filter(Boolean).map((line) => line.slice(3)), ...ignored.split("\0").filter(Boolean)].filter((path) => !foldedPath(path).startsWith(KEPT_WORKTREES));
}

async function isSameOnDisk(one, other) {
  const [first, second] = await Promise.all([one, other].map((path) => readFile(path).catch((error) => (error.code === "ENOENT" ? null : error))));
  if (first === null || second === null) return first === second;
  return Buffer.isBuffer(first) && Buffer.isBuffer(second) && first.equals(second);
}

const keepDifferent = async (paths, one, other) => {
  const same = await Promise.all(paths.map((path) => isSameOnDisk(join(one, path), join(other, path))));
  return paths.filter((_, index) => !same[index]);
};

/** What Claude would read or run in this worktree and not in its main checkout. */
export async function startupFilesBrought(worktree, main) {
  const head = (await git(main, ["rev-parse", "--verify", "HEAD"])).trim();
  return keepDifferent(await startupChanges(worktree, head, "HEAD", await uncommittedPaths(worktree)), worktree, main);
}

/** The same for a plain folder laid out as another, by the startup files at its top: a link to the other's own is the same. */
export async function startupFilesBroughtAtTop(folder, original) {
  const names = (await readdir(folder)).filter((name) => isReadAtStart(foldedPath(name)));
  const [here, there] = await Promise.all([folder, original].map((root) => Promise.all(names.map((name) => realpath(join(root, name)).catch(() => null)))));
  return names.filter((_, index) => here[index] !== there[index]);
}

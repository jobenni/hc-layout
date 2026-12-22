// What git says of a checkout, and the actions the thread's card offers on it.

import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { run } from "./run.js";

const FETCH_MS = 15000;
const HOOKS_MS = 180000;

const git = (folder, args, options) => run("git", args, { cwd: folder, ...options });

export function parseStatus(porcelain) {
  const status = { branch: null, upstream: null, ahead: 0, behind: 0, files: [] };
  const fields = porcelain.split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const line = fields[index];
    if (line.startsWith("# branch.head ")) status.branch = line.slice(14) === "(detached)" ? null : line.slice(14);
    else if (line.startsWith("# branch.upstream ")) status.upstream = line.slice(18);
    else if (line.startsWith("# branch.ab ")) [status.ahead, status.behind] = line.slice(12).split(" ").map((count) => Math.abs(Number(count)));
    else if (line.startsWith("1 ") || line.startsWith("u ")) status.files.push({ path: line.split(" ").slice(line[0] === "1" ? 8 : 10).join(" "), state: line.slice(2, 4) });
    else if (line.startsWith("2 ")) { status.files.push({ path: line.split(" ").slice(9).join(" "), state: line.slice(2, 4), from: fields[index + 1] }); index += 1; }
    else if (line.startsWith("? ")) status.files.push({ path: line.slice(2), state: "??" });
  }
  return status;
}

export async function gitStatus(folder) {
  const [porcelain, numstat] = await Promise.all([
    git(folder, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]),
    git(folder, ["diff", "--numstat", "HEAD"]).catch(() => ""),
  ]);
  const counts = numstat.trim().split("\n").filter(Boolean).map((line) => line.split("\t"));
  const sum = (column) => counts.reduce((total, line) => total + (Number(line[column]) || 0), 0);
  return { ...parseStatus(porcelain), added: sum(0), removed: sum(1) };
}

export const currentBranch = async (folder) => (await git(folder, ["branch", "--show-current"]).catch(() => "")).trim() || null;

export async function defaultBranch(folder) {
  const head = await git(folder, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).catch(() => "");
  if (head.trim()) return head.trim();
  for (const name of ["origin/main", "origin/master", "main", "master"]) {
    if (await git(folder, ["rev-parse", "--verify", "--quiet", name]).catch(() => "")) return name;
  }
  return "HEAD";
}

/**
 * scope "working": uncommitted changes, new files included; "branch": since it left `base`, the
 * default branch otherwise; "commit": what one commit changed. files: with "working", these alone.
 */
export async function gitDiff(folder, { scope = "working", ignoreSpace = false, base, commit: hash, files } = {}) {
  const flags = ["--no-color", "--no-ext-diff", "-M", ...(ignoreSpace ? ["-w"] : [])];
  if (scope === "branch") return git(folder, ["diff", ...flags, `${await commitOf(folder, base ?? await defaultBranch(folder))}...HEAD`]);
  if (scope === "commit") return git(folder, ["show", "--format=", "-m", "--first-parent", ...flags, await commitOf(folder, hash)]);
  const only = files ? ["--", ...files.map(literal)] : [];
  const tracked = await git(folder, ["diff", ...flags, "HEAD", ...only]).catch(() => git(folder, ["diff", ...flags, "--cached", ...only]));
  const added = (await git(folder, ["ls-files", "--others", "--exclude-standard", "-z", ...only])).split("\0").filter(Boolean).slice(0, 200);
  const fresh = await Promise.all(added.map((path) => git(folder, ["diff", ...flags, "--no-index", "--", "/dev/null", path], { okCodes: [0, 1] })));
  return [tracked, ...fresh].join("");
}

/** The commit a name stands for: also what keeps an option from passing for a name. */
async function commitOf(folder, name) {
  const hash = await git(folder, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}^{commit}`]).catch(() => "");
  if (!hash) throw new Error(`Commit ou branche introuvable : ${name}`);
  return hash.trim();
}

const COMMITS_LISTED = 200;
const COMMIT_START = "\u0001";

export async function branchCommits(folder, base) {
  const from = base ?? await defaultBranch(folder);
  const range = `${await commitOf(folder, from)}..HEAD`;
  const text = await git(folder, ["log", `--max-count=${COMMITS_LISTED}`, "--numstat", "--first-parent", `--format=${COMMIT_START}%H%x00%s%x00%an%x00%aI`, range]);
  const commits = text.split(COMMIT_START).slice(1).map((block) => {
    const [head, ...lines] = block.split("\n");
    const [hash, subject, author, at] = head.split("\0");
    const counts = lines.filter(Boolean).map((line) => line.split("\t"));
    const sum = (column) => counts.reduce((total, line) => total + (Number(line[column]) || 0), 0);
    return { hash, subject, author, at, added: sum(0), removed: sum(1) };
  });
  return { base: from, commits };
}

export async function branches(folder) {
  const text = await git(folder, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)\t%(worktreepath)\t%(HEAD)", "refs/heads", "refs/remotes/origin"]);
  return text.trim().split("\n").filter(Boolean).map((line) => {
    const [name, worktree, head] = line.split("\t");
    return { name, worktree: worktree || null, current: head === "*", remote: name.startsWith("origin/") };
  }).filter(({ name }) => name !== "origin" && name !== "origin/HEAD");
}

export const switchBranch = (folder, name) => git(folder, name.startsWith("origin/") ? ["switch", "--track", name] : ["switch", name]);
export const createBranch = (folder, name) => git(folder, ["switch", "-c", name]);

export const slugOf = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "") || "thread";

export const branchExists = (folder, branch) => git(folder, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);
const isPresent = (path) => stat(path).then(() => true, () => false);

/** A new branch in a folder of its own: "nom", then "nom-2" when the branch or the folder is taken. */
export async function addWorktree({ folder, repository, branch, base, worktreesFolder }) {
  const parent = join(worktreesFolder.replace(/^~(?=\/|$)/, homedir()), repository);
  const targetOf = (name) => join(parent, name.replaceAll("/", "-"));
  let name = branch;
  for (let count = 2; await branchExists(folder, name) || await isPresent(targetOf(name)); count += 1) name = `${branch}-${count}`;
  await mkdir(parent, { recursive: true });
  await addWorktreeAt({ folder, target: targetOf(name), branch: name, base });
  return { folder: targetOf(name), branch: name };
}

/** A new branch, checked out in `target`, which does not exist yet. */
export async function addWorktreeAt({ folder, target, branch, base }) {
  const from = base ?? await defaultBranch(folder);
  if (from.startsWith("origin/")) await git(folder, ["fetch", "--quiet", "origin", from.slice("origin/".length)], { timeout: FETCH_MS }).catch(() => {});
  // Without --no-track, the new branch would follow, and push to, the branch it starts from.
  await git(folder, ["worktree", "add", "--no-track", "-b", branch, target, await commitOf(folder, from)], { timeout: HOOKS_MS });
}

const literal = (path) => `:(top,literal)${path}`;

/** files: only these, as gitStatus names them; what else is staged stays staged. */
export async function commit(folder, message, files) {
  if (!files) {
    await git(folder, ["add", "--all"]);
    return git(folder, ["commit", "--file=-"], { input: message, timeout: HOOKS_MS });
  }
  const chosen = (await gitStatus(folder)).files.filter(({ path }) => files.includes(path));
  if (chosen.length === 0) throw new Error("Aucun fichier choisi n'a changé");
  const unstaged = chosen.filter(({ state }) => state[1] !== ".").map(({ path }) => literal(path));
  if (unstaged.length > 0) await git(folder, ["add", "--all", "--", ...unstaged]);
  // A renamed file is two for git: the new name, and the old one that goes.
  const names = chosen.flatMap(({ path, from }) => [path, from].filter(Boolean)).map(literal);
  await git(folder, ["commit", "--file=-", "--only", "--", ...names], { input: message, timeout: HOOKS_MS });
}

export async function push(folder) {
  const { upstream, branch } = await gitStatus(folder);
  if (!branch) throw new Error("Aucune branche à pousser : HEAD est détaché");
  const followsItself = upstream?.endsWith(`/${branch}`);
  await git(folder, followsItself ? ["push"] : ["push", "--set-upstream", "origin", branch], { timeout: HOOKS_MS });
}

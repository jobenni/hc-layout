// The git a launch, a resume and Nettoyer need, on the task's machine. runGit, defaultBaseRef,
// branchExists and addWorktree come from gh-issues git.js (Herdr refuses imports between mods), with
// a longer timeout for `worktree add`. Only deleteBranch deletes a branch, for « Nettoyer et supprimer
// la branche ».

import { exec } from "herdr";
import { REV_PARSE_CHECKOUT, checkoutOf } from "./task-operations.js";

const GIT_TIMEOUT_MS = 30000;
const WORKTREE_ADD_TIMEOUT_MS = 60000;

/** git's stdout as written (never trimmed), or throws its first error line. */
export async function runGit(args, cwd, on, timeout = GIT_TIMEOUT_MS) {
  const result = await exec("git", args, { cwd, on, timeout });
  if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim().split("\n")[0] || "git a échoué");
  return result.stdout;
}

export async function defaultBaseRef(repoPath, on) {
  let ref;
  try { ref = (await runGit(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repoPath, on)).trim(); }
  catch { return "HEAD"; }
  try { await runGit(["fetch", "origin", ref.replace(/^origin\//, "")], repoPath, on); } catch {}
  return ref;
}

/** The ref a worktree starts from: a project's "origin/HEAD" is the remote's default branch, fetched first. */
export async function resolveBaseRef(repoPath, baseRef, on) {
  if (!baseRef || baseRef === "origin/HEAD") return defaultBaseRef(repoPath, on);
  if (baseRef.startsWith("origin/")) {
    try { await runGit(["fetch", "origin", baseRef.slice("origin/".length)], repoPath, on); } catch {}
  }
  return baseRef;
}

export async function branchExists(repoPath, branch, on) {
  const result = await exec("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: repoPath, on });
  return result.code === 0;
}

/** The repo's local branch names. */
export async function localBranches(repoPath, on) {
  const stdout = await runGit(["for-each-ref", "--format=%(refname:short)", "refs/heads/"], repoPath, on);
  return new Set(stdout.split("\n").filter(Boolean));
}

/** A worktree at `path` on `branch`: the branch as it is when it exists, else made from `baseRef`. */
export async function addWorktree(repoPath, path, branch, baseRef, on) {
  const args = (await branchExists(repoPath, branch, on))
    ? ["worktree", "add", path, branch]
    : ["worktree", "add", "-b", branch, path, baseRef];
  await runGit(args, repoPath, on, WORKTREE_ADD_TIMEOUT_MS);
}

/** Forgets the worktrees whose folder is gone (git then accepts a new worktree at their path). */
export async function pruneWorktrees(mainPath, on) {
  await runGit(["worktree", "prune"], mainPath, on);
}

/** checkoutOf for the checkout holding `folder`: { root, main, linked }. */
export async function checkout(folder, on) {
  return checkoutOf(await runGit(REV_PARSE_CHECKOUT, folder, on));
}

/** The branch checked out in `folder`, "" when detached or unknown. */
export async function currentBranch(folder, on) {
  try {
    return (await runGit(["branch", "--show-current"], folder, on)).trim();
  } catch {
    return "";
  }
}

/** `git status --porcelain --ignored` of a checkout, raw (paths unescaped by parsePorcelain, ignored ones `!!`). */
export function porcelainWithIgnored(folder, on) {
  return runGit(["--no-optional-locks", "-c", "core.quotePath=false", "status", "--porcelain", "--ignored"], folder, on);
}

/** How many commits of the checkout's HEAD no branch, tag or remote branch holds (0 on a branch). */
export async function strayCommits(folder, on) {
  return Number((await runGit(["rev-list", "--count", "HEAD", "--not", "--branches", "--tags", "--remotes"], folder, on)).trim()) || 0;
}

/**
 * How many commits of local `branch` no other branch, remote branch or tag holds: what deleting it
 * loses. A pushed branch counts 0, its remote copy holding them.
 */
export async function branchOnlyCommits(repoPath, branch, on) {
  const args = ["rev-list", "--count", `refs/heads/${branch}`, "--not", `--exclude=${branch}`, "--branches", "--remotes", "--tags"];
  return Number((await runGit(args, repoPath, on)).trim()) || 0;
}

/** The remote's default branch ("main"), "" when origin/HEAD is unknown. */
export async function defaultBranch(repoPath, on) {
  try { return (await runGit(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], repoPath, on)).trim().replace(/^origin\//, ""); }
  catch { return ""; }
}

/** Deletes local `branch`, merged or not (Nettoyer showed the commits it loses first). */
export async function deleteBranch(repoPath, branch, on) {
  await runGit(["branch", "-D", branch], repoPath, on);
}

/** Removes the worktree folder and git's record of it; `force` only for « Supprimer quand même ». The branch stays. */
export async function removeWorktree(mainPath, worktreePath, { force }, on) {
  await runGit(["worktree", "remove", ...(force ? ["--force"] : []), worktreePath], mainPath, on);
}

export async function folderExists(path, on) {
  const result = await exec("sh", ["-c", 'test -d "$1"', "sh", path], { on });
  return result.code === 0;
}

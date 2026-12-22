// A worktree on a pull request's branch, to work on it or read it with a thread.

import { mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "./run.js";
import { startupChanges } from "./startup-files.js";
import { parseWorktrees } from "./worktrees.js";

const FETCH_MS = 60000;
const HOOKS_MS = 180000;
// The repository may keep its hooks among its files: a stranger's branch must not run its own.
const WITHOUT_HOOKS = ["-c", "core.hooksPath=/dev/null"];

const git = (folder, args, options) => run("git", args, { cwd: folder, ...options });
const isPresent = (path) => stat(path).then(() => true, () => false);
const hasBranch = (folder, branch) => git(folder, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).then(() => true, () => false);

/** Someone else's branch must not bring orders for the Claude that will read it. */
async function refuseForeignSettings(folder, { baseBranch }, commit) {
  await git(folder, ["fetch", "--quiet", "origin", `+refs/heads/${baseBranch}:refs/remotes/origin/${baseBranch}`], { timeout: FETCH_MS });
  const changed = await startupChanges(folder, `origin/${baseBranch}`, commit);
  if (changed.length > 0) throw new Error(`Cette pull request vient d'un autre dépôt et change ce que Claude lit ou lance en démarrant (${changed.slice(0, 5).join(", ")}) : relis-la avant de l'ouvrir ici.`);
}

/**
 * pull: { number, headBranch, baseBranch, fromFork } of PullRequestDetail; host: "github" | "azure".
 * → { folder, branch }. A worktree already on that branch is used as it is; a branch that exists keeps its commits.
 */
export async function checkoutPullRequest({ folder, repository, host, pull, worktreesFolder }) {
  const { number, headBranch, baseBranch, fromFork } = pull;
  for (const name of [headBranch, baseBranch]) await git(folder, ["check-ref-format", "--branch", name]).catch(() => { throw new Error(`Nom de branche refusé par git : ${name}`); });
  if (fromFork && host !== "github") throw new Error("Azure DevOps ne donne pas la branche d'un autre dépôt : récupère-la à la main.");
  const branch = fromFork ? `pr-${number}` : headBranch;
  const open = parseWorktrees(await git(folder, ["worktree", "list", "--porcelain", "-z"])).find((worktree) => worktree.branch === branch);
  if (open) return { folder: open.folder, branch };
  const tracked = fromFork ? `refs/remotes/pull/${number}` : `refs/remotes/origin/${headBranch}`;
  await git(folder, ["fetch", "--quiet", "origin", `+${fromFork ? `refs/pull/${number}/head` : `refs/heads/${headBranch}`}:${tracked}`], { timeout: FETCH_MS });
  const commit = (await git(folder, ["rev-parse", "--verify", `${tracked}^{commit}`])).trim();
  if (fromFork) await refuseForeignSettings(folder, pull, commit);
  const parent = join(worktreesFolder.replace(/^~(?=\/|$)/, homedir()), repository);
  let target = join(parent, branch.replaceAll("/", "-"));
  for (let count = 2; await isPresent(target); count += 1) target = join(parent, `${branch.replaceAll("/", "-")}-${count}`);
  await mkdir(parent, { recursive: true });
  const isKnown = await hasBranch(folder, branch);
  const trust = fromFork ? WITHOUT_HOOKS : [];
  await git(folder, [...trust, "worktree", "add", ...(isKnown ? [target, branch] : [fromFork ? "--no-track" : "--track", "-b", branch, target, fromFork ? commit : `origin/${headBranch}`])], { timeout: HOOKS_MS });
  // Behind the host, it catches up; with commits of its own, it stays as the person left it.
  if (isKnown) await git(target, [...trust, "merge", "--ff-only", "--quiet", commit]).catch(() => {});
  return { folder: target, branch };
}

// Worktrees that can go (protocol/worktree.d.ts). What is not known for sure keeps one: a git that does not
// answer, a pull request that cannot be read, processes that cannot be listed.

import { realpath, stat } from "node:fs/promises";
import { run } from "./run.js";
import { gitStatus } from "./git.js";
import { holds, lsof, parseFolders } from "./tools/servers.js";

const READ_AT_ONCE = 4;
const IGNORED_LISTED = 20;
const REMOVE_MS = 120000;

const git = (folder, args, options) => run("git", args, { cwd: folder, ...options });
const isFolder = async (path) => (await stat(path).catch(() => null))?.isDirectory() === true;
const plural = (count, one, many) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

export function parseWorktrees(porcelain) {
  return porcelain.split("\0\0").filter(Boolean).map((block) => {
    const fields = new Map(block.split("\0").filter(Boolean).map((line) => { const at = line.indexOf(" "); return at === -1 ? [line, ""] : [line.slice(0, at), line.slice(at + 1)]; }));
    return { folder: fields.get("worktree"), head: fields.get("HEAD") ?? "", branch: fields.get("branch")?.replace(/^refs\/heads\//, "") ?? null, isLocked: fields.has("locked"), isBare: fields.has("bare") };
  });
}

/** Folders the person's processes run in. */
async function foldersInUse() {
  const folders = [...parseFolders(await lsof(["-a", "-u", String(process.getuid()), "-d", "cwd", "-F", "pn"])).values()];
  // This very process runs somewhere: an empty list is an answer that failed.
  if (folders.length === 0) throw new Error("Les processus en cours n'ont pas pu être listés");
  return folders;
}

async function ignoredFiles(folder) {
  const text = await git(folder, ["status", "--porcelain=v1", "-z", "--ignored=traditional", "--untracked-files=normal"]);
  return text.split("\0").filter((line) => line.startsWith("!! ")).map((line) => line.slice(3));
}

// What an install, a build or a run makes again by itself. Everything else git ignores exists nowhere else.
const REMADE = /(^|\/)(node_modules|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|target|dist|build|\.next|\.nuxt|\.output|\.svelte-kit|\.turbo|\.parcel-cache|\.cache|coverage|\.gradle|DerivedData|Pods)\/$|(^|\/)(\.DS_Store|\.eslintcache|[^/]+\.pyc|[^/]+\.tsbuildinfo)$/;
const isLostForGood = (path) => !REMADE.test(path);
const namedShortly = (paths) => (paths.length > 5 ? `${paths.slice(0, 5).join(", ")} et ${paths.length - 5} de plus` : paths.join(", "));

async function eachAtOnce(list, work) {
  const queue = list.entries();
  const results = [];
  await Promise.all(Array.from({ length: READ_AT_ONCE }, async () => { for (const [index, value] of queue) results[index] = await work(value); }));
  return results;
}

export class Worktrees {
  /**
   * projects: Projects; threads: Threads;
   * readPullRequests([{ project, folder, branch }]): learns the state of these branches' pull requests;
   * mergedHead({ project, folder, branch }) → the last commit of a merged one, null when none is.
   */
  constructor({ projects, threads, readPullRequests, mergedHead }) {
    Object.assign(this, { projects, threads, readPullRequests, mergedHead });
  }

  async report({ project = null } = {}) {
    const chosen = project ? [this.projects.get(project)] : this.projects.list();
    const inUse = await foldersInUse();
    const threads = this.allThreads();
    const found = (await eachAtOnce(chosen, async (owner) => (await this.of(owner)).map((worktree) => ({ owner, worktree })))).flat();
    await this.readPullRequests(found.filter(({ worktree }) => worktree.branch).map(({ owner, worktree }) => ({ project: owner.id, folder: worktree.folder, branch: worktree.branch })));
    const all = found.map(({ worktree }) => worktree.folder);
    const worktrees = await eachAtOnce(found, ({ owner, worktree }) => this.examine(owner, worktree, { inUse, threads, all }));
    return { worktrees: worktrees.sort((one, other) => Number(other.removable) - Number(one.removable) || one.folder.localeCompare(other.folder)), readAt: new Date().toISOString() };
  }

  allThreads() {
    return [...this.threads.list(), ...this.threads.list({ archived: true })];
  }

  /** A project's worktrees on disk, its main checkout left out. */
  async of({ folder }) {
    if (!await isFolder(folder)) return [];
    const [, ...linked] = parseWorktrees(await git(folder, ["worktree", "list", "--porcelain", "-z"]).catch(() => ""));
    const present = await Promise.all(linked.map(async (worktree) => !worktree.isBare && await isFolder(worktree.folder)));
    return linked.filter((_, index) => present[index]);
  }

  async examine(owner, { folder, head, branch, isLocked }, { inUse, threads, all }) {
    const own = threads.filter((thread) => holds(folder, thread.folder));
    const report = { folder, project: owner.id, branch, head, threads: own.map(({ id }) => id), doneBecause: [], obstacles: [], removable: false, ignored: [], losesForGood: [] };
    try {
      const places = [folder, await realpath(folder)];
      const [status, unpushed, ignored, mergedAt] = await Promise.all([
        gitStatus(folder), git(folder, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).then(Number), ignoredFiles(folder), branch ? this.mergedHead({ project: owner.id, folder, branch }) : null,
      ]);
      const isMerged = mergedAt !== null;
      if (own.length > 0 && own.every(({ settledAt, archivedAt }) => settledAt || archivedAt)) report.doneBecause.push("settled");
      if (isMerged) report.doneBecause.push("merged");
      const busy = own.filter(({ status: { kind } }) => !["idle", "failed"].includes(kind));
      const processes = inUse.filter((path) => places.some((place) => holds(place, path))).length;
      const nested = all.filter((other) => other !== folder && holds(folder, other));
      report.losesForGood = ignored.filter(isLostForGood);
      report.ignored = [...report.losesForGood, ...ignored.filter((path) => !isLostForGood(path))].slice(0, IGNORED_LISTED);
      report.obstacles = [
        report.doneBecause.length === 0 && (own.length === 0 ? "Aucun thread n'y a travaillé et sa pull request n'est pas fusionnée" : "Un de ses threads n'est pas rangé"),
        status.files.length > 0 && plural(status.files.length, "fichier modifié sans commit", "fichiers modifiés sans commit"),
        // Squashed or rebased, then deleted on the host: the merged pull request ended on this very commit.
        unpushed > 0 && mergedAt !== head && plural(unpushed, "commit jamais poussé", "commits jamais poussés"),
        busy.length > 0 && `« ${busy[0]?.title} » y est ouvert`,
        processes > 0 && plural(processes, "processus y tourne", "processus y tournent"),
        nested.length > 0 && "Un autre worktree est rangé dedans",
        isLocked && "Git le dit verrouillé",
      ].filter(Boolean);
    } catch (error) {
      report.obstacles = [`État inconnu : ${error.message.split("\n")[0]}`];
    }
    report.removable = report.obstacles.length === 0;
    return report;
  }

  async remove({ worktrees }) {
    const results = [];
    // One at a time: git locks the list of a repository's worktrees.
    for (const { folder, ...seen } of worktrees) results.push({ folder, ...await this.removeOne(folder, seen).then(() => ({ removed: true, problem: null }), (error) => ({ removed: false, problem: error.message })) });
    return { results };
  }

  async removeOne(folder, { head, losesForGood = [] }) {
    const { project: owner } = await this.projects.folderOf(folder);
    const known = await this.of(owner);
    const worktree = known.find((other) => other.folder === folder);
    if (!worktree) throw new Error("Ce n'est pas un worktree de ce projet");
    if (worktree.head !== head) throw new Error("Il a changé depuis le relevé : relance le relevé");
    const report = await this.examine(owner, worktree, { inUse: await foldersInUse(), threads: this.allThreads(), all: known.map((other) => other.folder) });
    if (!report.removable) throw new Error(report.obstacles.join(" ; "));
    const unseen = report.losesForGood.filter((path) => !losesForGood.includes(path));
    if (unseen.length > 0) throw new Error(`Il contient des fichiers que git ne garde nulle part et qui seraient perdus : ${namedShortly(unseen)}`);
    // Without --force, git refuses by itself what would have changed since.
    await git(owner.folder, ["worktree", "remove", "--", folder], { timeout: REMOVE_MS });
  }
}

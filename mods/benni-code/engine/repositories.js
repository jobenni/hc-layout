// A project folder that holds several repositories: which ones, and a worktree of each side by side.

import { mkdir, readFile, readdir, rm, stat, symlink } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { homedir } from "node:os";
import { run } from "./run.js";
import { addWorktreeAt, branchExists, currentBranch } from "./git.js";
import { parseRemote } from "./projects.js";

const LOOKED_AT = 400;
const REPOSITORIES_MAX = 128;
const TAKEN_WITHOUT_ASKING = 8;
const LEFT_OUT = new Set(["node_modules", ".git", ".DS_Store"]);

const git = (folder, args) => run("git", args, { cwd: folder });

async function foldersIn(folder) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !LEFT_OUT.has(entry.name)).slice(0, LOOKED_AT).map(({ name }) => join(folder, name));
}

/** A checkout of its own: another repository's worktree is not one. */
async function isRepository(folder) {
  const mark = join(folder, ".git");
  const facts = await stat(mark).catch(() => null);
  if (!facts) return false;
  return facts.isDirectory() || !/\/worktrees\//.test(await readFile(mark, "utf8").catch(() => "/worktrees/"));
}

async function repositoryFolders(root) {
  if (await isRepository(root)) return [root];
  const found = [];
  for (const folder of await foldersIn(root)) {
    if (await isRepository(folder)) found.push(folder);
    else for (const deeper of await foldersIn(folder)) if (await isRepository(deeper)) found.push(deeper);
  }
  return found.slice(0, REPOSITORIES_MAX);
}

/** Those of a project's folder, one or two levels down; the folder itself, "", when it is one. */
export async function repositoriesOf(root) {
  return Promise.all((await repositoryFolders(root)).map(async (folder) => {
    const [remote, branch, head] = await Promise.all([git(folder, ["remote", "get-url", "origin"]).catch(() => null), currentBranch(folder), git(folder, ["rev-parse", "--verify", "--quiet", "HEAD"]).catch(() => "")]);
    return { path: relative(root, folder), name: basename(folder), folder, branch, repository: remote && parseRemote(remote), hasCommits: head.trim() !== "" };
  }));
}

/** paths: those chosen; without it, all of them when they are few. */
export async function chosenRepositories(root, paths) {
  const usable = (await repositoriesOf(root)).filter(({ hasCommits }) => hasCommits);
  if (usable.length === 0) throw new Error("Aucun dépôt avec un commit dans ce dossier : pas de worktree possible");
  if (paths === undefined) {
    if (usable.length > TAKEN_WITHOUT_ASKING) throw new Error(`Ce projet a ${usable.length} dépôts : choisis ceux du thread`);
    return usable;
  }
  if (!Array.isArray(paths)) throw new Error("Dépôts du thread : une liste est attendue");
  const chosen = usable.filter(({ path }) => paths.includes(path));
  if (chosen.length === 0 || chosen.length < new Set(paths).size) throw new Error("Un des dépôts choisis n'est plus dans ce dossier");
  return chosen;
}

/** One branch, a worktree per repository, laid out as in the project; its other files are links to the project's own. */
export async function addWorktrees({ root, name: project, repositories, branch, base, worktreesFolder }) {
  const parent = join(worktreesFolder.replace(/^~(?=\/|$)/, homedir()), project);
  const targetOf = (name) => join(parent, name.replaceAll("/", "-"));
  const isTaken = async (name) => Boolean(await stat(targetOf(name)).catch(() => null)) || (await Promise.all(repositories.map(({ folder }) => branchExists(folder, name)))).includes(true);
  let name = branch;
  for (let count = 2; await isTaken(name); count += 1) name = `${branch}-${count}`;
  const target = targetOf(name);
  const made = [];
  try {
    for (const { folder, path } of repositories) {
      await mkdir(dirname(join(target, path)), { recursive: true });
      await addWorktreeAt({ folder, target: join(target, path), branch: name, base });
      made.push({ folder, path: join(target, path) });
    }
    await linkOthers(root, target, await repositoryFolders(root));
  } catch (error) {
    // Made a moment ago and empty of any work: nothing is lost with them.
    for (const { folder, path } of made) await git(folder, ["worktree", "remove", "--force", path]).then(() => git(folder, ["branch", "-D", name])).catch(() => {});
    await rm(target, { recursive: true, force: true });
    throw error;
  }
  return { folder: target, branch: name };
}

/** repositories: all of the project's: one the thread did not choose is left out, not linked. */
async function linkOthers(from, to, repositories) {
  for (const { name } of await readdir(from, { withFileTypes: true })) {
    const source = join(from, name);
    if (LEFT_OUT.has(name) || await stat(join(source, ".git")).catch(() => null)) continue;
    if (repositories.some((folder) => folder.startsWith(`${source}/`))) await linkOthers(source, join(to, name), repositories);
    else {
      await mkdir(to, { recursive: true });
      await symlink(source, join(to, name));
    }
  }
}

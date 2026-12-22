// Projects: the main checkout each session folder belongs to.

import { stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { EFFORTS, INTERACTION_MODES, RUNTIME_MODES, ifGiven, yesOrNo } from "./checked.js";
import { run } from "./run.js";
import { readJson, statePath, writeJson } from "./files.js";
import { checkedAction } from "./project-actions.js";

const PROJECTS_FILE = statePath("projects.json");
const ROOTS_FILE = statePath("project-roots.json");
// A worktree whose folder is gone still names its repository in its path.
const LOST_WORKTREE = [
  /^(.*)\/\.claude\/worktrees\/[^/]+/,
  /^(.*)\/\.worktrees\/[^/]+/,
  /^(.*)-worktrees\/[^/]+/,
];
const GIT_AT_ONCE = 12;
/** Each thread without a project has a folder of its own in it; together they are shown as one project. */
export const SCRATCH_FOLDER = statePath("scratch");
/** A folder someone asked about, with no conversation in it: a repository inside a project, for one. */
const ONLY_ASKED_ABOUT = 1;
const isScratch = (folder) => folder === SCRATCH_FOLDER || folder.startsWith(`${SCRATCH_FOLDER}/`);
const NAMED_WORKTREE = /^(.*\/\.(?:herdr\/worktrees|t3\/worktrees|orca\/workspaces)\/([^/]+))\//;

export const projectIdOf = (folder) => createHash("sha256").update(folder).digest("hex").slice(0, 16);

export function parseRemote(url) {
  const match = /(?:@|:\/\/(?:[^@/]+@)?)([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!match) return null;
  const [, hostName, path] = match;
  const parts = path.split("/").filter((part) => part !== "_git" && part !== "v3");
  const name = parts.pop();
  const host = /github/.test(hostName) ? "github" : /azure|visualstudio/.test(hostName) ? "azure" : /gitlab/.test(hostName) ? "gitlab" : "other";
  const owner = parts.join("/");
  const webUrl = {
    github: `https://github.com/${owner}/${name}`,
    azure: `https://dev.azure.com/${owner}/_git/${name}`,
  }[host] ?? `https://${hostName}/${path}`;
  return { host, owner, name, url: webUrl };
}

const isFolder = async (path) => (await stat(path).catch(() => null))?.isDirectory() === true;

async function checkoutOf(folder) {
  if (!await isFolder(folder)) {
    const root = LOST_WORKTREE.map((pattern) => pattern.exec(folder)?.[1]).find(Boolean) ?? null;
    const [, among = null, lostName = null] = NAMED_WORKTREE.exec(`${folder}/`) ?? [];
    return { root, worktree: Boolean(root ?? lostName), lostName, among };
  }
  try {
    const [common, top] = (await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], { cwd: folder })).trim().split("\n");
    const root = basename(common) === ".git" ? dirname(common) : top;
    return { root, worktree: root !== top, lostName: null };
  } catch {
    return { root: folder, worktree: false, lostName: null, plain: true };
  }
}

/**
 * Folder → the checkout it belongs to: { root, worktree }. A worktree that is gone has no root, but
 * the name of its repository and the folder it stood in, `among` others. Only what git said is kept.
 */
class Checkouts {
  async load() {
    this.byFolder = new Map(Object.entries(await readJson(ROOTS_FILE, {}).catch(() => ({}))));
  }

  async learn(folders) {
    const unknown = [...new Set(folders)].filter((folder) => !this.byFolder.has(folder) && !isScratch(folder));
    if (unknown.length === 0) return;
    await eachAtOnce(unknown, async (folder) => this.byFolder.set(folder, await checkoutOf(folder)));
    await this.save();
  }

  /** Said by the engine, that made the folder or was asked to file it there: git would not know. */
  async place(folder, { root, worktree }) {
    this.byFolder.set(folder, { root, worktree, lostName: null });
    await this.save();
  }

  async save() {
    await writeJson(ROOTS_FILE, Object.fromEntries([...this.byFolder].filter(([, { root, plain }]) => root && !plain)));
  }

  rootOf(folder) {
    const { root = null, lostName = null, among = null } = this.byFolder.get(folder) ?? {};
    if (root) return root;
    if (isScratch(folder)) return SCRATCH_FOLDER;
    const named = lostName && [...this.byFolder.values()].find((checkout) => checkout.root && basename(checkout.root).toLowerCase() === lostName.toLowerCase());
    return named?.root ?? among ?? folder;
  }

  isWorktree(folder) {
    return this.byFolder.get(folder)?.worktree ?? false;
  }
}

async function eachAtOnce(list, work) {
  const queue = [...list];
  await Promise.all(Array.from({ length: GIT_AT_ONCE }, async () => {
    while (queue.length > 0) await work(queue.shift());
  }));
}

const CHANGEABLE = ["name", "pinned", "hidden", "scripts", "configDir", "defaults", "agentTools"];
const NO_DEFAULTS = { model: null, effort: null, runtimeMode: null, interactionMode: null, newThreadIn: null };
const DEFAULT_CHOICES = {
  effort: EFFORTS, runtimeMode: RUNTIME_MODES, interactionMode: INTERACTION_MODES, newThreadIn: ["checkout", "worktree"],
};

function checkedDefaults(defaults) {
  for (const [name, value] of Object.entries(defaults)) {
    if (!(name in NO_DEFAULTS)) throw new Error(`Réglage de projet inconnu : ${name}`);
    if (value !== null && !(DEFAULT_CHOICES[name] ?? [value]).includes(value)) throw new Error(`Valeur inconnue pour ${name} : ${value}`);
  }
  return defaults;
}

export class Projects {
  checkouts = new Checkouts();
  byId = new Map();
  saved = {};

  async load() {
    this.saved = await readJson(PROJECTS_FILE, {});
    await this.checkouts.load();
    const added = Object.values(this.saved).filter(({ folder }) => folder);
    await this.know(added.map(({ folder, configDir, addedAt }) => ({ folder, configDir, mtime: Date.parse(addedAt) })));
  }

  /** Files each session ({ folder, configDir, mtime }) under its project, making those not seen yet. */
  async know(sessions) {
    await this.checkouts.learn(sessions.map(({ folder }) => folder));
    const newest = new Map();
    for (const session of sessions) {
      const root = this.checkouts.rootOf(session.folder);
      if (!(newest.get(root)?.mtime >= session.mtime)) newest.set(root, session);
    }
    await eachAtOnce([...newest], async ([root, { configDir, mtime }]) => {
      const id = projectIdOf(root);
      const known = this.byId.get(id) ?? await this.build(id, root);
      if (!this.byId.has(id)) this.byId.set(id, known);
      if (mtime > known.mtime) Object.assign(known, { mtime, updatedAt: new Date(mtime).toISOString(), configDir: this.saved[id]?.configDir ?? configDir });
    });
  }

  async build(id, root) {
    const saved = this.saved[id] ?? {};
    const remote = await run("git", ["remote", "get-url", "origin"], { cwd: root }).catch(() => null);
    return {
      id, name: saved.name ?? (root === SCRATCH_FOLDER ? "Sans projet" : root === homedir() ? "~" : basename(root)), scratch: root === SCRATCH_FOLDER, folder: root, configDir: saved.configDir ?? null,
      repository: remote ? parseRemote(remote) : null, pinned: saved.pinned ?? false, hidden: saved.hidden ?? false,
      scripts: (saved.scripts ?? []).flatMap((script) => { try { return [checkedAction(script)]; } catch { return []; } }), defaults: { ...NO_DEFAULTS, ...saved.defaults }, agentTools: saved.agentTools === true, updatedAt: new Date(0).toISOString(), mtime: 0, gone: !await isFolder(root),
    };
  }

  get(id) {
    const project = this.byId.get(id);
    if (!project) throw new Error("Projet inconnu");
    return shown(project);
  }

  /** Where an already known folder belongs, without waiting. */
  placeOf(folder) {
    return { project: projectIdOf(this.checkouts.rootOf(folder)), worktree: this.checkouts.isWorktree(folder) };
  }

  /** The project's folder a folder of worktrees was laid out as, for one this app made; null otherwise. */
  laidOutAs(folder) {
    return this.checkouts.isWorktree(folder) ? this.checkouts.rootOf(folder) : null;
  }

  async folderOf(folder) {
    if (!this.byId.has(this.placeOf(folder).project)) await this.know([{ folder, configDir: null, mtime: ONLY_ASKED_ABOUT }]);
    const { project, worktree } = this.placeOf(folder);
    return { project: this.get(project), worktree };
  }

  /** The login of the projects that share the repository's owner, else the one used last. */
  usualConfigDir(folder) {
    const owner = folder && this.byId.get(projectIdOf(folder))?.repository?.owner;
    const known = [...this.byId.values()].filter(({ configDir }) => configDir).sort((a, b) => b.mtime - a.mtime);
    return (known.find(({ repository }) => owner && repository?.owner === owner) ?? known[0])?.configDir ?? null;
  }

  async add(folder, fallbackConfigDir) {
    const path = resolve(folder.replace(/^~(?=\/|$)/, homedir()));
    if (!await isFolder(path)) throw new Error(`Ce dossier n'existe pas : ${folder}`);
    // A folder of a thread without a project becomes one of its own.
    if (isScratch(path) && path !== SCRATCH_FOLDER) await this.checkouts.place(path, { root: path, worktree: false });
    const { project } = await this.folderOf(path);
    const configDir = project.configDir ?? this.usualConfigDir(project.folder) ?? fallbackConfigDir;
    await this.save(project.id, { folder: project.folder, configDir, hidden: false, addedAt: new Date().toISOString() });
    Object.assign(this.byId.get(project.id), { configDir, hidden: false });
    return this.get(project.id);
  }

  async change(id, change) {
    const { defaults } = this.get(id);
    ifGiven(change.pinned, yesOrNo, "Projet épinglé");
    ifGiven(change.hidden, yesOrNo, "Projet masqué");
    ifGiven(change.agentTools, yesOrNo, "Outils des agents");
    if (change.scripts) change = { ...change, scripts: change.scripts.map(checkedAction) };
    if (change.defaults) change = { ...change, defaults: { ...defaults, ...checkedDefaults(change.defaults) } };
    const known = Object.fromEntries(Object.entries(change).filter(([name, value]) => CHANGEABLE.includes(name) && value !== undefined));
    Object.assign(this.byId.get(id), known);
    await this.save(id, known);
    return this.get(id);
  }

  async save(id, change) {
    this.saved[id] = { ...this.saved[id], ...change };
    await writeJson(PROJECTS_FILE, this.saved);
  }

  /** `used`, the ids of projects with a thread, also brings those whose folder is gone and that of threads without a project. */
  list(used = new Set()) {
    const isListed = ({ id, gone, scratch, mtime }) => !gone && !scratch && (mtime > ONLY_ASKED_ABOUT || this.saved[id]?.folder);
    return [...this.byId.values()].filter((project) => isListed(project) || used.has(project.id)).map(shown);
  }
}

const shown = ({ mtime, gone, ...project }) => project;

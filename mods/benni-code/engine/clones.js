// Repositories being cloned, in the background. An address may carry a password: only what precedes and
// follows it is shown, and what git prints is told only as a percentage or a plain reason.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const KEPT = 10;
const TOLD_EVERY_MS = 300;
const STEPS = { Counting: "count", Compressing: "compress", Receiving: "receive", Resolving: "resolve", Updating: "checkout" };
const PROGRESS = /(Counting|Compressing|Receiving|Resolving|Updating) [a-z]+:\s+(\d+)%/g;
const ADDRESS = /^(?:https?:\/\/|ssh:\/\/|git:\/\/|file:\/\/\/|\/|[\w.-]+@[\w.-]+:)[^\s\0]+$/;
const REASONS = [
  [/could not resolve host|unable to access|timed out|connection refused/i, "Le serveur ne répond pas"],
  [/authentication failed|could not read (username|password)|permission denied|403/i, "Accès refusé : ce compte ne peut pas lire ce dépôt"],
  [/not found|does not exist|does not appear to be a git repository/i, "Dépôt introuvable à cette adresse"],
  [/no space left/i, "Le disque est plein"],
];

const withoutPassword = (url) => url.replace(/(:\/\/)[^/@\s]*@/, "$1");
const nameOf = (url) => url.replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).pop();

export class Clones {
  byId = new Map();
  children = new Map();

  /** cloned(folder) → the project made of it, a promise. */
  constructor({ cloned, changed = () => {} }) {
    Object.assign(this, { cloned, changed });
  }

  list() {
    return [...this.byId.values()];
  }

  /** parent: the folder it goes in, under `name`. */
  async start({ url, parent, name = nameOf(url ?? "") }) {
    if (typeof url !== "string" || !ADDRESS.test(url)) throw new Error("Adresse de dépôt illisible");
    if (!/^[^/\0]+$/.test(name) || name.startsWith("-") || [".", ".."].includes(name)) throw new Error("Nom de dossier illisible");
    const into = parent?.replace(/^~(?=\/|$)/, homedir());
    if (!isAbsolute(into ?? "")) throw new Error("Choisis le dossier où cloner");
    const folder = join(into, name);
    if (await stat(folder).catch(() => null) || this.list().some((clone) => clone.folder === folder && clone.state.kind === "running")) throw new Error(`Ce dossier existe déjà : ${folder}`);
    await mkdir(into, { recursive: true });
    const id = randomUUID();
    this.byId.set(id, { id, url: withoutPassword(url), folder, startedAt: new Date().toISOString(), state: { kind: "running", step: "connect", percent: null } });
    for (const old of this.list().filter(({ state }) => state.kind !== "running").slice(0, -KEPT)) this.byId.delete(old.id);
    this.run(id, url, folder);
    this.changed();
    return this.byId.get(id);
  }

  run(id, url, folder) {
    const child = spawn("git", ["clone", "--progress", "--", url, folder], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } });
    this.children.set(id, child);
    let printed = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      printed = (printed + chunk).slice(-4000);
      const [, step, percent] = [...printed.matchAll(PROGRESS)].at(-1) ?? [];
      if (step) this.progress(id, STEPS[step], Number(percent));
    });
    child.once("error", () => this.over(id, folder, "Git n'a pas pu être lancé"));
    child.once("close", (code) => this.over(id, folder, code === 0 ? null : REASONS.find(([pattern]) => pattern.test(printed))?.[1] ?? `Git a échoué (code ${code})`));
  }

  progress(id, step, percent) {
    const { state } = this.byId.get(id);
    if (state.step === step && state.percent === percent) return;
    this.set(id, { kind: "running", step, percent });
  }

  set(id, state) {
    if (!this.byId.has(id)) return;
    this.byId.set(id, { ...this.byId.get(id), state });
    if (state.kind !== "running") return this.changed();
    this.telling ??= setTimeout(() => { this.telling = null; this.changed(); }, TOLD_EVERY_MS);
  }

  async over(id, folder, problem) {
    if (!this.children.delete(id)) return;
    if (problem === null) return this.cloned(folder).then(({ id: project }) => this.set(id, { kind: "done", project }), (error) => this.set(id, { kind: "failed", problem: error.message }));
    // Git removes what it made when it fails; stopped, it may not have had the time.
    await rm(folder, { recursive: true, force: true });
    this.set(id, { kind: "failed", problem: this.stopped?.has(id) ? "Clonage arrêté" : problem });
  }

  stop(id) {
    const child = this.children.get(id);
    if (!child) throw new Error("Ce clonage est terminé");
    (this.stopped ??= new Set()).add(id);
    child.kill();
  }

  async stopAll() {
    clearTimeout(this.telling);
    await Promise.all([...this.children].map(([id, child]) => new Promise((resolve) => { child.once("close", resolve); this.stop(id); })));
  }
}

// Groups of threads. Each thread's mark names its group; this file keeps their names. A group nobody is
// in any more is forgotten.

import { randomUUID } from "node:crypto";
import { readJson, statePath, writeJson } from "./files.js";

const GROUPS_FILE = statePath("groups.json");

function checkedName(name) {
  if (typeof name !== "string" || !name.trim()) throw new Error("Donne un nom au groupe");
  return name.trim();
}

export class Groups {
  byId = new Map();

  /** threads: Threads, whose marks hold { group }. */
  constructor(threads) {
    this.threads = threads;
  }

  async load() {
    this.byId = new Map((await readJson(GROUPS_FILE, [])).map((group) => [group.id, group]));
  }

  list() {
    return [...this.byId.values()];
  }

  get(id) {
    const group = this.byId.get(id);
    if (!group) throw new Error("Ce groupe n'existe plus");
    return group;
  }

  /** Null for a group that is gone. */
  of(thread) {
    const { group } = this.threads.marks.get(thread);
    return this.byId.has(group) ? group : null;
  }

  async create({ name, threads }) {
    const group = { id: randomUUID(), name: checkedName(name), createdAt: new Date().toISOString() };
    if (!Array.isArray(threads) || threads.length === 0) throw new Error("Choisis au moins un thread");
    threads.forEach((thread) => this.threads.sourceOf(thread));
    this.byId.set(group.id, group);
    await this.move(threads, group.id);
    return group;
  }

  async join({ id, threads }) {
    this.get(id);
    threads.forEach((thread) => this.threads.sourceOf(thread));
    await this.move(threads, id);
  }

  leave({ threads }) {
    return this.move(threads, null);
  }

  async rename({ id, name }) {
    const group = { ...this.get(id), name: checkedName(name) };
    this.byId.set(id, group);
    await this.save();
    return group;
  }

  async move(threads, group) {
    await Promise.all(threads.map((thread) => this.threads.mark(thread, { group })));
    await this.forgetEmpty();
  }

  async forgetEmpty() {
    const used = new Set([...this.threads.marks.byId.values()].map(({ group }) => group));
    for (const id of this.byId.keys()) if (!used.has(id)) this.byId.delete(id);
    await this.save();
  }

  async save() {
    await writeJson(GROUPS_FILE, this.list());
    this.threads.engine.topics.moved("shell");
  }
}

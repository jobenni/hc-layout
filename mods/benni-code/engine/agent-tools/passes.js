// The pass that says which thread a tool call comes from: made for one running Claude, dead with it. It is
// kept in a file only its owner reads, so that no command line and no environment holds it.

import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export class Passes {
  /** pass → thread id */
  threads = new Map();
  files = new Set();

  constructor(folder) {
    this.folder = folder;
  }

  /** Those of an engine that died are worth nothing: their files go. */
  forgetOld() {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(this.folder)) if (!this.files.has(join(this.folder, name))) rmSync(join(this.folder, name), { force: true });
  }

  open(thread) {
    const pass = randomBytes(32).toString("hex");
    const file = join(this.folder, randomBytes(8).toString("hex"));
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    writeFileSync(file, pass, { mode: 0o600, flag: "wx" });
    this.threads.set(pass, thread);
    this.files.add(file);
    return { file, close: () => { this.threads.delete(pass); this.files.delete(file); rmSync(file, { force: true }); } };
  }

  /** authorization: the header of a call. */
  threadOf(authorization) {
    const thread = this.threads.get(/^Bearer ([0-9a-f]{64})$/.exec(authorization ?? "")?.[1]);
    if (!thread) throw new Error("Cet accès n'est plus valable");
    return thread;
  }
}

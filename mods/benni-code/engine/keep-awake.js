// Keeps this Mac from sleeping while an agent works here. caffeinate watches the engine's own pid, so that it
// never outlives it.

import { spawn } from "node:child_process";

export class KeepAwake {
  child = null;

  /** isNeeded() → whether an agent works and the person wants it. */
  constructor({ isNeeded, problem = () => {} }) {
    Object.assign(this, { isNeeded, problem });
  }

  tick() {
    if (this.isNeeded()) this.start();
    else this.stop();
  }

  start() {
    if (this.child) return;
    const child = spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
    this.child = child;
    child.once("error", (error) => { this.problem(error, "caffeinate"); });
    child.once("exit", () => { if (this.child === child) this.child = null; });
  }

  stop() {
    this.child?.kill();
    this.child = null;
  }
}

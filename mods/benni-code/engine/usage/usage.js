// The engine's side of the usage worker: started on the first question, one answer per question.

import { setTimeout } from "node:timers/promises";
import { Worker } from "node:worker_threads";

const SAVE_AT_MOST_MS = 3000;

export class Usage {
  constructor({ dirs, usageFile, pricesFile, ownPricesFile, isOffline = false, onMoved = () => {} }) {
    Object.assign(this, { workerData: { dirs, usageFile, pricesFile, ownPricesFile, isOffline }, onMoved, worker: null, waiting: new Map(), nextId: 1 });
  }

  start() {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { workerData: this.workerData });
    worker.unref();
    worker.on("message", ({ id, answer, reading, error, moved }) => {
      if (moved) return this.onMoved();
      const { resolve, reject } = this.waiting.get(id);
      this.waiting.delete(id);
      if (error) reject(new Error(`Lecture de l'usage impossible : ${error}`));
      else resolve({ answer, reading });
      if (this.waiting.size === 0) worker.unref();
    });
    worker.on("error", (error) => this.fail(worker, error.message));
    worker.on("exit", () => this.fail(worker, "le lecteur s'est arrêté"));
    return worker;
  }

  fail(worker, reason) {
    if (this.worker !== worker) return;
    this.worker = null;
    for (const { reject } of this.waiting.values()) reject(new Error(`Lecture de l'usage impossible : ${reason}`));
    this.waiting.clear();
  }

  ask(question, params = {}) {
    this.worker ??= this.start();
    this.worker.ref();
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ id, question, params });
    });
  }

  async stop() {
    if (!this.worker) return;
    // Claude deletes old transcripts: what was read of them is written before leaving.
    const saved = this.ask("save").catch(() => {});
    await Promise.race([saved, setTimeout(SAVE_AT_MOST_MS)]);
    await this.worker?.terminate();
  }
}

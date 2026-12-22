// The shells and monitors a Claude left running behind the conversation, as its stream tells them.

import { open, readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";

const OUTPUT_SHOWN = 64 * 1024;
const KEPT = 30;
const WORK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ENDS = { completed: "done", failed: "failed" };
const OUTPUT_PATH = /Output is being written to: (\/.+?\.output)(?=\.\s|\.?$)/m;
const OUTPUTS_FOLDER = `/private/tmp/claude-${process.getuid?.()}`;
const COLOURS = /\u001b\[[0-9;?]*[A-Za-z]/g;

export class BackgroundWork {
  byId = new Map();

  /** itemOf(toolUseId) → the timeline's item of that call, which knows the command. */
  constructor(itemOf) {
    this.itemOf = itemOf;
  }

  hear({ subtype, tasks, ...task }) {
    if (subtype === "task_started" && task.task_type === "local_bash" && task.is_backgrounded) this.started(task);
    if (subtype === "task_notification") this.ended(task.task_id, ENDS[task.status] ?? "stopped", task.output_file);
    if (subtype !== "background_tasks_changed") return;
    for (const running of tasks) if (running.task_type === "local_bash" && !this.byId.has(running.task_id)) this.started(running);
    for (const { id, state } of this.byId.values()) if (state === "running" && !tasks.some(({ task_id: running }) => running === id)) this.ended(id, "stopped");
  }

  started({ task_id: id, tool_use_id: toolUseId, description }) {
    if (!WORK_ID.test(id)) return;
    const known = this.byId.get(id);
    this.byId.set(id, { id, toolUseId: toolUseId ?? known?.toolUseId, description: description ?? "", state: "running", startedAt: known?.startedAt ?? new Date().toISOString(), endedAt: null, output: null });
    const over = [...this.byId.values()].filter(({ state }) => state !== "running");
    for (const { id: old } of over.slice(0, Math.max(0, this.byId.size - KEPT))) this.byId.delete(old);
  }

  ended(id, state, output) {
    const work = this.byId.get(id);
    if (work?.state === "running") this.byId.set(id, { ...work, state, endedAt: new Date().toISOString(), output: output ?? work.output });
  }

  /** Its Claude left, and what it started with it. */
  allOver() {
    for (const id of this.byId.keys()) this.ended(id, "stopped");
  }

  list() {
    return [...this.byId.values()].map(({ id, toolUseId, description, state, startedAt, endedAt }) => {
      const call = this.itemOf(toolUseId);
      return { id, kind: call?.tool === "Monitor" ? "monitor" : "shell", title: description, command: call?.input?.command ?? "", state, startedAt, endedAt };
    });
  }

  get(id) {
    const work = this.byId.get(id);
    if (!work) throw new Error("Travail de fond inconnu");
    return work;
  }

  /** The end of what it wrote so far. session: Claude's session, which names the folder of its outputs. */
  async outputOf(id, session) {
    const { toolUseId, output } = this.get(id);
    const told = output ?? OUTPUT_PATH.exec(this.itemOf(toolUseId)?.output ?? "")?.[1];
    const path = told && basename(told) === `${id}.output` ? told : await findOutput(session, id);
    if (!path) return { text: "", leftOut: 0 };
    return endOf(path);
  }
}

async function findOutput(session, id) {
  for (const project of await readdir(OUTPUTS_FOLDER).catch(() => [])) {
    const path = join(OUTPUTS_FOLDER, project, session, "tasks", `${id}.output`);
    if (await stat(path).catch(() => null)) return path;
  }
  return null;
}

async function endOf(path) {
  const file = await open(path, "r").catch(() => null);
  if (!file) return { text: "", leftOut: 0 };
  try {
    const { size } = await file.stat();
    const leftOut = Math.max(0, size - OUTPUT_SHOWN);
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size - leftOut), 0, size - leftOut, leftOut);
    return { text: buffer.subarray(0, bytesRead).toString("utf8").replace(COLOURS, ""), leftOut };
  } finally {
    await file.close();
  }
}

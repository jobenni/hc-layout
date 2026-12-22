import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = await mkdtemp(join(tmpdir(), "benni-engine-"));
process.env.BENNI_ENGINE_HOME = home;
const GROUPS = ["files", "schedule", "machine", "workflow"];
const { watchedTopic } = await import("../../mods/benni-code/engine/tools/watched-topic.js");

function fakeEngine() {
  const topics = new Map();
  const moved = [];
  const stops = [];
  const created = [];
  return {
    created, moved, readers: topics, stop: () => stops.forEach((stop) => stop()),
    registerTopic: (name, reader) => topics.set(name, reader), onStop: (stop) => stops.push(stop), problem: (error) => { throw error; },
    topics: { moved: (topic) => moved.push(topic), isWatched: () => true },
    projects: { list: () => [], get: (id) => ({ id, scripts: [] }), folderOf: async () => null },
    threads: { ready: Promise.resolve(), list: () => [], create: async (params) => { created.push(params); return { id: "fil" }; } },
    settings: { value: { defaultRuntimeMode: "auto" } }, sessions: { byId: new Map() },
  };
}

test("every group exports the methods its types name, and a task reaches thread.create", async (t) => {
  t.after(() => rm(home, { recursive: true, force: true }));
  const { readFile } = await import("node:fs/promises");
  const engine = fakeEngine();
  const all = {};
  for (const group of GROUPS) {
    const methods = (await import(`../../mods/benni-code/engine/rpc/${group}.js`)).methods(engine);
    const typed = [...(await readFile(new URL(`../../mods/benni-code/engine/protocol/${group}.d.ts`, import.meta.url), "utf8")).matchAll(/^ {2}"([\w.]+)":/gm)].map(([, name]) => name);
    assert.deepEqual(Object.keys(methods).sort(), typed.sort());
    Object.assign(all, methods);
  }
  const task = await all["schedule.save"]({ title: "T", prompt: "Salut", project: "p", model: "haiku", effort: null, runtimeMode: "auto", interactionMode: "plan", workspace: { in: "worktree" }, timing: { kind: "interval", everyMinutes: 5 }, enabled: false });
  assert.deepEqual((await all["schedule.run"]({ id: task.id })).state, { kind: "started", thread: "fil" });
  assert.deepEqual(engine.created, [{ project: "p", text: "Salut", model: "haiku", runtimeMode: "auto", interactionMode: "plan", workspace: { in: "worktree" } }]);
  assert.ok(engine.moved.includes("schedule"));
  assert.equal(engine.readers.get("schedule").read("").tasks.length, 1);
  assert.equal((await all["schedule.preview"]({ timing: { kind: "cron", expressions: ["0 9 * * *"] } })).times.length, 5);
  engine.stop();
});

test("a watched topic whose first reading failed says so, then moves to what the next one reads", async () => {
  const engine = fakeEngine();
  let failure = new Error("hc n'a pas répondu à temps");
  watchedTopic(engine, "x:", { everyMs: 5, read: async () => { if (failure) throw failure; return 1; } });
  const { open, read } = engine.readers.get("x:");
  engine.problem = () => {};
  await open("a");
  assert.throws(() => read("a"), /à temps/);
  failure = null;
  while (engine.moved.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(read("a"), 1);
  engine.stop();
});

test("a watched topic moves only when its value changes", async () => {
  const engine = fakeEngine();
  let value = 1;
  watchedTopic(engine, "x:", { everyMs: 5, read: async () => value });
  const { open, read } = engine.readers.get("x:");
  await open("a");
  assert.equal(read("a"), 1);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(engine.moved, []);
  value = 2;
  while (engine.moved.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([engine.moved, read("a")], [["x:a"], 2]);
  engine.stop();
});

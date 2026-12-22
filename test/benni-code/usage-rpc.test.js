import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = await mkdtemp(join(tmpdir(), "benni-usage-rpc-"));
process.env.BENNI_ENGINE_HOME = join(home, "state");
await mkdir(join(home, "state/usage"), { recursive: true });
await writeFile(join(home, "state/usage/prices.json"), JSON.stringify({ fetchedAt: Date.now(), table: { "claude-test": { base: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, cacheWrite1h: 1 }, tiers: [], fast: null, us: null } } }));

async function transcript(account, session, cwd, id, model = "claude-test") {
  await mkdir(join(home, account, "projects/-x"), { recursive: true });
  await writeFile(join(home, account, "projects/-x", `${session}.jsonl`), `${JSON.stringify({ type: "assistant", cwd, timestamp: new Date().toISOString(), message: { id, model, usage: { input_tokens: 10, output_tokens: 1 } } })}\n`);
}
await transcript(".claude", "s1", "/repo", "m1");
await transcript(".claude", "s2", "/repo/.worktrees/a", "m2");
await transcript(".claude-exemple", "s3", "/other", "m3", "mystery");

const { methods } = await import("../../mods/benni-code/engine/rpc/usage.js");
let moved = 0;
const stops = [];
const start = () => methods({
  threads: { threadOf: (session) => session, sessionsOf: (id) => [id] },
  sessions: { dirs: [join(home, ".claude"), join(home, ".claude-exemple")], byId: new Map([["s1", { title: "Premier fil" }]]) },
  projects: { folderOf: async (folder) => { const root = folder.replace(/\/\.worktrees.*/, ""); return { project: { id: root, name: root.slice(1), folder: root }, worktree: root !== folder }; } },
  topics: { moved: () => { moved += 1; } }, registerTopic: () => {}, onStop: (stop) => stops.push(stop),
});
const rpc = start();
after(async () => { for (const stop of stops) await stop(); await rm(home, { recursive: true, force: true }); });

test("the summary splits the same total by day, model, project and account", async () => {
  const summary = await rpc["usage.summary"]({ days: 7, refresh: true });
  assert.equal(summary.reading, null);
  assert.equal(summary.days.length, 7);
  assert.equal(summary.totals.totalTokens, 33);
  assert.equal(summary.totals.costUsd, 22);
  assert.deepEqual(summary.projects.map(({ name, totalTokens, threads, costUsd }) => [name, totalTokens, threads, costUsd]), [["repo", 22, 2, 22], ["other", 11, 1, null]], "worktrees join their project");
  assert.deepEqual(summary.accounts.map(({ name, totalTokens }) => [name, totalTokens]), [["principal", 22], ["exemple", 11]]);
  assert.deepEqual(summary.models.map(({ model, costUsd }) => [model, costUsd]), [["claude-test", 22], ["mystery", null]]);
  assert.match(summary.prices.source, /litellm/);
  assert.equal(moved, 1, "views holding the topic are told");
});

test("threads carry their title and project, and one thread has its own totals", async () => {
  const { threads } = await rpc["usage.threads"]({ days: 30, project: "/repo" });
  assert.deepEqual(threads.map(({ thread, title, project }) => [thread, title, project]).sort(), [["s1", "Premier fil", "/repo"], ["s2", null, "/repo"]]);
  const { totals } = await rpc["usage.thread"]({ id: "s1" });
  assert.equal(totals.totalTokens, 11);
});

test("an unknown window is refused", async () => {
  await assert.rejects(rpc["usage.summary"]({ days: 12 }), /7, 30 ou 90/);
  await assert.rejects(rpc["usage.summary"]({ days: 7, day: "2026-12-01" }), /période de 1 jour/);
});

test("one day comes by hour, and every hour adds up to the day", async () => {
  const today = await rpc["usage.summary"]({ days: 1 });
  assert.deepEqual([today.days.length, today.hours.length >= 23, today.totals.totalTokens], [1, true, 33]);
  assert.equal(today.hours.reduce((total, { totalTokens }) => total + totalTokens, 0), 33);
  assert.equal(new Date(today.hours[0].at).getHours(), 0);
  const yesterday = await rpc["usage.summary"]({ days: 1, day: "2026-12-01" });
  assert.deepEqual([yesterday.since, yesterday.until, yesterday.totals.messages], ["2026-12-01", "2026-12-01", 0]);
  assert.equal((await rpc["usage.summary"]({ days: 7 })).hours, null);
});

test("figures narrow to one login, one model, or both", async () => {
  const account = join(home, ".claude-exemple");
  assert.equal((await rpc["usage.summary"]({ days: 7, account })).totals.totalTokens, 11);
  assert.equal((await rpc["usage.summary"]({ days: 7, model: "claude-test" })).totals.totalTokens, 22);
  assert.equal((await rpc["usage.calendar"]({ days: 7, account, model: "claude-test" })).activeDays, 0);
  assert.deepEqual((await rpc["usage.threads"]({ days: 7, account })).threads.map(({ thread }) => thread), ["s3"]);
});

test("the person's own price counts for that model, and can be taken back", async () => {
  const costOf = async () => (await rpc["usage.summary"]({ days: 7 })).models.find(({ model }) => model === "mystery").costUsd;
  assert.deepEqual((await rpc["usage.setPrice"]({ model: "Mystery", price: { input: 100000, output: 1000000 } })).overrides, [{ model: "mystery", input: 100000, output: 1000000 }]);
  assert.equal(await costOf(), 2);
  assert.equal((await rpc["usage.summary"]({ days: 7 })).prices.overrides.length, 1);
  await assert.rejects(rpc["usage.setPrice"]({ model: "mystery", price: { input: -1, output: 1 } }), /positif/);
  await rpc["usage.setPrice"]({ model: "mystery", price: null });
  assert.equal(await costOf(), null);
});

test("figures outlive the transcripts Claude cleans up, across a restart", async () => {
  for (const stop of stops.splice(0)) await stop();
  await rm(join(home, ".claude/projects"), { recursive: true, force: true });
  const summary = await start()["usage.summary"]({ days: 7, refresh: true });
  assert.equal(summary.totals.totalTokens, 33);
});

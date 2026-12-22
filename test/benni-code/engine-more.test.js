// Groups, titles, issues, sub-agents, projects' defaults, limits and worktrees, on a real engine with a fake
// Claude and a fake gh.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const FAKE_GH = fileURLToPath(new URL("./engine-fake-gh.js", import.meta.url));
chmodSync(FAKE_GH, 0o755);
const engine = new EngineUnderTest();
const bin = join(engine.root, "bin");
const worldFile = join(engine.root, "world.json");
const env = { PATH: `${bin}:${process.env.PATH}`, FAKE_GH_WORLD: worldFile, BENNI_ENGINE_BEAT_MS: "50", BENNI_ENGINE_RIVAL_MS: "0" };
const setWorld = (world) => writeFileSync(worldFile, JSON.stringify(world));
const summary = async (id) => (await engine.thread(id)).summary;

before(async () => {
  mkdirSync(bin);
  symlinkSync(FAKE_GH, join(bin, "gh"));
  writeFileSync(join(bin, "mise"), "#!/bin/sh\necho '{}'\n", { mode: 0o755 });
  engine.git("remote", "add", "origin", "https://github.com/moi/depot.git");
  setWorld({ pull: { headRefName: "aucune" } });
  await engine.start(env);
});
after(() => engine.end());

const answered = async (text, more) => { const id = await engine.create(text, more); await engine.afterTurns(id, 1); return id; };

test("a group gathers threads, a fork joins it, and it goes with its last thread", async () => {
  const [one, two] = [await answered("un"), await answered("deux")];
  const group = await engine.rpc("group.create", { name: "  Refonte ", threads: [one] });
  assert.equal(group.name, "Refonte");
  await engine.rpc("group.join", { id: group.id, threads: [two] });
  const { id: fork } = await engine.rpc("thread.fork", { id: two });
  assert.deepEqual([(await summary(one)).group, (await summary(two)).group, (await summary(fork)).group], [group.id, group.id, group.id]);
  await engine.rpc("group.rename", { id: group.id, name: "Refonte 2" });
  await engine.stop();
  await engine.start(env);
  assert.deepEqual((await engine.shell()).groups.map(({ name }) => name), ["Refonte 2"]);
  await engine.rpc("group.leave", { threads: [one, two, fork] });
  assert.deepEqual((await engine.shell()).groups, []);
  await assert.rejects(engine.rpc("group.join", { id: group.id, threads: [one] }), /n'existe plus/);
  await assert.rejects(engine.rpc("group.create", { name: "x", threads: ["inconnu"] }), /inconnu/);
});

test("a title is made again from what the person said, even over one written by hand", async () => {
  const id = await answered("première demande");
  await engine.rpc("thread.send", { id, text: "puis la suite" });
  await engine.afterTurns(id, 2);
  await engine.rpc("thread.mark", { id, title: "À la main" });
  const { title } = await engine.rpc("thread.regenerateTitle", { id });
  assert.match(title, /première demande\s+puis la suite/);
  assert.equal((await summary(id)).title, title);
});

test("a project gives its new threads their login, model, modes and place, which the message can override", async () => {
  const project = await engine.rpc("project.add", { folder: engine.repository });
  assert.deepEqual(project.defaults, { model: null, effort: null, runtimeMode: null, interactionMode: null, newThreadIn: null });
  await engine.rpc("project.change", { id: project.id, defaults: { effort: "low", interactionMode: "plan" } });
  const changed = await engine.rpc("project.change", { id: project.id, configDir: engine.configDir, defaults: { runtimeMode: "acceptEdits" } });
  assert.deepEqual([changed.defaults.effort, changed.defaults.runtimeMode], ["low", "acceptEdits"]);
  const own = await summary(await answered("défauts", { workspace: undefined }));
  assert.deepEqual([own.effort, own.runtimeMode, own.interactionMode, own.worktree], ["low", "acceptEdits", "plan", false]);
  assert.equal((await summary(await answered("autre", { effort: "high" }))).effort, "high");
  await assert.rejects(engine.rpc("project.change", { id: project.id, configDir: "/ailleurs" }), /Compte inconnu/);
  await assert.rejects(engine.rpc("project.change", { id: project.id, defaults: { effort: "énorme" } }), /inconnue/);
  await engine.rpc("project.change", { id: project.id, defaults: { effort: null, runtimeMode: null, interactionMode: null } });
});

test("a turn refused by a usage limit says which and until when, survives a restart, and goes on by hand", async () => {
  const resets = Math.floor(Date.now() / 1000) + 3600;
  const id = await engine.create(`limit ${resets}`);
  const resetsAt = new Date(resets * 1000).toISOString();
  const { limit, status } = (await engine.threadWhere(id, ({ summary: { limit: stop } }) => stop !== null)).summary;
  assert.deepEqual([limit.window, limit.resetsAt, limit.resumesAt, status.kind], ["5 heures", resetsAt, null, "failed"]);
  await engine.rpc("thread.resumeAtReset", { id, on: true });
  await engine.stop();
  await engine.start(env);
  assert.equal((await summary(id)).limit.resumesAt, new Date(resets * 1000 + 30000).toISOString());
  await engine.rpc("thread.resume", { id });
  const thread = await engine.threadWhere(id, ({ summary: { limit: stop }, items }) => stop === null && items.some(({ automatic }) => automatic === "resume"));
  assert.match(said(thread).at(-1), /Reprends là où tu t'étais arrêté/);
  await assert.rejects(engine.rpc("thread.resume", { id }), /Aucune limite/);
});

test("a scheduled task speaks to an existing thread, after its present turn", async () => {
  const id = await engine.create("long");
  await engine.threadWhere(id, ({ summary: { status } }) => status.kind === "working");
  const { project } = await summary(id);
  const task = await engine.rpc("schedule.save", {
    title: "Suite", prompt: "message prévu", project, model: null, effort: null, runtimeMode: "auto", interactionMode: "build", workspace: { in: "checkout" },
    timing: { kind: "once", at: new Date(Date.now() + 400).toISOString() }, enabled: true, target: { in: "thread", thread: id }, gate: { command: "test -f a.txt" },
  });
  await engine.threadWhere(id, ({ queue }) => queue.some(({ text }) => text === "message prévu"));
  await engine.rpc("thread.send", { id, text: "fini", steer: true });
  assert.equal(said(await engine.afterTurns(id, 2)).at(-1), "message prévu");
  const { runs: [run] } = await engine.rpc("schedule.history", { task: task.id });
  assert.deepEqual(run.state, { kind: "started", thread: id });
});

test("a sub-agent's conversation is read from its own file", async () => {
  const id = await engine.create("agent ls");
  const { subagents: [subagent], requests } = await engine.threadWhere(id, ({ requests: asked }) => asked.length > 0);
  await engine.rpc("thread.respond", { id, request: requests[0].id, decision: "allow" });
  assert.deepEqual((await engine.rpc("thread.subagent", { id, subagent: subagent.id })).items, []);
  const folder = join(engine.configDir, "projects", engine.repository.replace(/[^a-zA-Z0-9]/g, "-"), id, "subagents");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "agent-a1.meta.json"), JSON.stringify({ toolUseId: subagent.id }));
  writeFileSync(join(folder, "agent-a1.jsonl"), `${JSON.stringify({ type: "user", uuid: "u1", isSidechain: true, timestamp: new Date().toISOString(), message: { role: "user", content: "liste les fichiers" } })}\n`);
  const { value } = await engine.topic(`subagent:${id}/${subagent.id}`);
  assert.deepEqual([value.subagent.name, value.items.map(({ text }) => text)], ["Explore", ["liste les fichiers"]]);
  await assert.rejects(engine.rpc("thread.subagent", { id, subagent: "../x" }), /inconnu/);
});

test("an issue is linked to a thread with what the forge says of it", async () => {
  const id = await answered("issue");
  setWorld({ issue: { title: "Écran vide" } });
  const issue = await engine.rpc("thread.linkIssue", { id, number: 12 });
  assert.deepEqual([issue.title, issue.state, issue.url], ["Écran vide", "open", "https://github.com/moi/depot/issues/12"]);
  await engine.rpc("thread.linkIssue", { id, number: 12 });
  assert.equal((await summary(id)).issues.length, 1);
  await engine.rpc("thread.unlinkIssue", { id, number: 12 });
  assert.deepEqual((await summary(id)).issues, []);
  setWorld({});
  await assert.rejects(engine.rpc("thread.linkIssue", { id, number: 99 }));
});

test("a merge that no engine saw happen settles the thread at the next start; what it is not told to leaves it", async () => {
  engine.git("switch", "-qc", "sujet");
  setWorld({ pull: { headRefName: "sujet" } });
  const id = await answered("sujet");
  await engine.stop();
  await engine.start(env);
  await engine.threadWhere(id, ({ summary: { pullRequest } }) => pullRequest?.state === "open");
  await engine.stop();
  setWorld({ pull: { headRefName: "sujet", state: "MERGED" } });
  await engine.start(env);
  await engine.threadWhere(id, ({ summary: { settledAt } }) => settledAt !== null);
  await engine.rpc("settings.change", { settleWhenMerged: false });
  assert.equal((await summary(id)).settledAt, null);
  await engine.rpc("settings.change", { settleWhenMerged: true });
  engine.git("switch", "-q", "main");
});

test("the limits of every login are read again on demand", async () => {
  const { accounts: [account] } = await engine.rpc("account.refresh", {});
  assert.deepEqual([account.problem, account.windows[0].usedPercent], [null, 24]);
  await assert.rejects(engine.rpc("account.refresh", { configDir: "/ailleurs" }), /inconnu/);
});

test("worktrees: only what is settled, saved, pushed and unused can go, and only when asked", async () => {
  const origin = join(engine.root, "origin.git");
  execFileSync("git", ["clone", "-q", "--bare", engine.repository, origin]);
  engine.git("remote", "set-url", "origin", origin);
  engine.git("fetch", "-q");
  const project = await engine.rpc("project.add", { folder: engine.repository });
  await engine.rpc("settings.change", { worktreesFolder: join(engine.root, "arbres") });
  const id = await answered("arbre à couper", { workspace: { in: "worktree" } });
  const { folder } = await summary(id);
  await engine.rpc("thread.stop", { id });
  const report = async () => (await engine.rpc("worktree.report", { project: project.id })).worktrees.find((worktree) => worktree.folder === folder);
  const obstacles = async () => (await report()).obstacles.join(" ; ");
  const remove = async (head, losesForGood) => (await engine.rpc("worktree.remove", { worktrees: [{ folder, head, losesForGood }] })).results[0];

  assert.match(await obstacles(), /pas rangé/);
  await engine.rpc("thread.mark", { id, settled: true });
  const ready = await report();
  assert.deepEqual([ready.removable, ready.doneBecause, ready.threads, ready.obstacles], [true, ["settled"], [id], []]);
  writeFileSync(join(folder, "neuf.txt"), "travail");
  assert.match(await obstacles(), /1 fichier modifié/);
  assert.match((await remove(ready.head)).problem, /1 fichier modifié/, "checked again right before");
  execFileSync("git", ["add", "."], { cwd: folder });
  execFileSync("git", ["commit", "-qm", "travail"], { cwd: folder });
  assert.match(await obstacles(), /1 commit jamais poussé/);
  assert.match((await remove(ready.head)).problem, /a changé depuis/);
  execFileSync("git", ["push", "-q", "origin", "HEAD"], { cwd: folder });
  const sleeper = spawn("sleep", ["30"], { cwd: folder, stdio: "ignore" });
  await until(async () => /1 processus/.test(await obstacles()), "le processus est vu");
  const left = new Promise((resolve) => { sleeper.once("exit", resolve); });
  sleeper.kill();
  await left;
  writeFileSync(join(engine.repository, ".git/info/exclude"), ".env\nnode_modules/\nsecrets/\n");
  for (const path of ["node_modules/x", "secrets/cle"]) { mkdirSync(join(folder, path, ".."), { recursive: true }); writeFileSync(join(folder, path), "x"); }
  writeFileSync(join(folder, ".env"), "CLE=1");
  const { head, removable, losesForGood, ignored } = await report();
  assert.deepEqual([removable, losesForGood, ignored], [true, [".env", "secrets/"], [".env", "secrets/", "node_modules/"]]);
  assert.match((await remove(head)).problem, /seraient perdus : \.env, secrets\//);
  assert.match((await remove(head, [".env"])).problem, /seraient perdus : secrets\//);
  assert.equal(existsSync(join(folder, ".env")), true);
  assert.deepEqual(await remove(head, losesForGood), { folder, removed: true, problem: null });
  assert.equal(existsSync(folder), false);
  assert.match(engine.git("branch", "--list", "arbre-a-couper"), /arbre-a-couper/, "its branch stays");
  assert.match((await engine.rpc("worktree.remove", { worktrees: [{ folder: engine.repository, head }] })).results[0].problem, /pas un worktree/);
});

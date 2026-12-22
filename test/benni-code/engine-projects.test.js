// Projects: several repositories in one folder, cloning, threads without one, threads filed elsewhere, and the
// project's own commands around a worktree.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const engine = new EngineUnderTest();
const shop = join(engine.root, "boutique");
const trees = join(engine.root, "arbres");
const caffeinated = join(engine.root, "caffeinate.log");
const git = (folder, ...args) => execFileSync("git", ["-c", "user.name=Essai", "-c", "user.email=essai@exemple.fr", ...args], { cwd: folder, encoding: "utf8" });
const makeRepository = (folder) => { mkdirSync(folder, { recursive: true }); git(folder, "init", "-q", "-b", "main"); writeFileSync(join(folder, "lisez.txt"), "un\n"); git(folder, "add", "."); git(folder, "commit", "-qm", "premier"); };

before(async () => {
  for (const path of ["api", "paquets/web"]) makeRepository(join(shop, path));
  git(join(shop, "api"), "worktree", "add", "-q", join(shop, "api-copie"));
  writeFileSync(join(shop, "NOTES.md"), "notes");
  for (const folder of [shop, join(engine.root, "partage"), join(engine.root, "suivi")]) engine.trustInClaude(folder);
  mkdirSync(join(engine.root, "bin"));
  writeFileSync(join(engine.root, "bin", "caffeinate"), `#!/bin/sh\necho "$@" >> ${caffeinated}\nexec sleep 60\n`, { mode: 0o755 });
  await engine.start({ PATH: `${join(engine.root, "bin")}:${process.env.PATH}`, BENNI_ENGINE_BEAT_MS: "50", BENNI_ENGINE_RIVAL_MS: "10", BENNI_ENGINE_MINUTE_MS: "20" });
  await engine.rpc("settings.change", { worktreesFolder: trees });
});
after(() => engine.end());

const add = (folder) => engine.rpc("project.add", { folder });
const projectNamed = async (name) => (await engine.shell()).projects.find((project) => project.name === name);

describe("projects", { concurrency: 3 }, () => {
test("the repositories of a folder are found, and a thread gets a worktree of each it chose", async () => {
  const project = await add(shop);
  const { repositories } = await engine.rpc("project.repositories", { id: project.id });
  assert.deepEqual(repositories.map(({ path, branch }) => [path, branch]), [["api", "main"], ["paquets/web", "main"]]);
  const { id } = await engine.rpc("thread.create", { project: project.id, text: "les deux", workspace: { in: "worktree", branch: "sujet" } });
  const { summary } = await engine.afterTurns(id, 1);
  assert.deepEqual([summary.folder, summary.project, summary.worktree, summary.branch, summary.repositories], [join(trees, "boutique", "sujet"), project.id, true, "sujet", ["api", "paquets/web"]]);
  for (const path of ["api", "paquets/web"]) assert.equal(git(join(summary.folder, path), "branch", "--show-current").trim(), "sujet");
  assert.ok(lstatSync(join(summary.folder, "NOTES.md")).isSymbolicLink());
  assert.equal(git(join(shop, "api"), "branch", "--show-current").trim(), "main");
  const one = await engine.rpc("thread.create", { project: project.id, text: "un seul", workspace: { in: "worktree", branch: "sujet", repositories: ["api"] } });
  const alone = (await engine.afterTurns(one.id, 1)).summary;
  assert.deepEqual([alone.branch, alone.repositories, existsSync(join(alone.folder, "paquets"))], ["sujet-2", ["api"], false]);
  const wrong = await engine.rpc("thread.create", { project: project.id, text: "x", workspace: { in: "worktree", branch: "faux", repositories: ["../ailleurs"] } });
  await engine.threadWhere(wrong.id, (thread) => thread.summary.status.kind === "failed");
  assert.ok(!existsSync(join(trees, "boutique", "faux")));
  await engine.rpc("git.status", { folder: join(shop, "api") });
  assert.equal(await projectNamed("api"), undefined, "a repository looked at is no project of its own");
});

test("a worktree that fails half way leaves nothing behind", async () => {
  const folder = join(engine.root, "bancal");
  makeRepository(join(folder, "un"));
  makeRepository(join(folder, "deux"));
  git(join(folder, "un"), "branch", "seule");
  const project = await add(folder);
  const { id } = await engine.rpc("thread.create", { project: project.id, text: "x", workspace: { in: "worktree", branch: "rate", base: "seule" } });
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "failed");
  assert.ok(!existsSync(join(trees, "bancal", "rate")));
  assert.equal(git(join(folder, "un"), "branch", "--list", "rate"), "");
});

test("a repository is cloned in the background and becomes a project; a password in its address is never told", async () => {
  const { id, folder } = await engine.rpc("project.clone", { url: engine.repository, parent: engine.root, name: "copie" });
  const state = async (which) => (await engine.topic("clones")).value.clones.find((clone) => clone.id === which).state;
  const done = await until(async () => { const now = await state(id); return now.kind !== "running" && now; });
  assert.deepEqual(done, { kind: "done", project: (await projectNamed("copie")).id });
  assert.ok(existsSync(join(folder, "a.txt")));
  await assert.rejects(engine.rpc("project.clone", { url: engine.repository, parent: engine.root, name: "copie" }), /existe déjà/);
  const failed = await engine.rpc("project.clone", { url: "https://moi:motdepasse@127.0.0.1:9/a/b.git", parent: engine.root });
  assert.equal(failed.url, "https://127.0.0.1:9/a/b.git");
  const problem = await until(async () => { const now = await state(failed.id); return now.kind === "failed" && now.problem; });
  assert.doesNotMatch(`${problem}${JSON.stringify(await engine.topic("clones"))}${engine.stderr}`, /motdepasse/);
  assert.ok(!existsSync(join(engine.root, "b")));
  for (const url of ["ext::sh -c touch% x", "--upload-pack=touch x", "a b"]) await assert.rejects(engine.rpc("project.clone", { url, parent: engine.root, name: "x" }), /illisible/, url);
  for (const name of ["../x", "-x", ".."]) await assert.rejects(engine.rpc("project.clone", { url: engine.repository, parent: engine.root, name }), /illisible/, name);
});

test("a thread needs no project, and its folder can become one", async () => {
  const { id } = await engine.rpc("thread.create", { text: "Une idée en l'air" });
  const { summary } = await engine.afterTurns(id, 1);
  assert.ok(summary.folder.startsWith(join(engine.state, "scratch")) && summary.folder.includes("une-idee-en-l-air"));
  const without = (await engine.shell()).projects.find((project) => project.id === summary.project);
  assert.deepEqual([without.name, without.scratch], ["Sans projet", true]);
  const project = await add(summary.folder);
  assert.equal(project.scratch, false);
  assert.equal((await engine.thread(id)).summary.project, project.id);
});

test("a thread is filed under another project and back, its folder unmoved", async () => {
  const id = await engine.create("à classer");
  const { summary } = await engine.afterTurns(id, 1);
  const other = await add(shop);
  await engine.rpc("thread.move", { id, project: other.id });
  const moved = (await engine.thread(id)).summary;
  assert.deepEqual([moved.project, moved.movedFrom, moved.folder], [other.id, summary.project, summary.folder]);
  await assert.rejects(engine.rpc("thread.move", { id, project: "rien" }), /inconnu/);
  await engine.rpc("thread.move", { id, project: null });
  assert.deepEqual([(await engine.thread(id)).summary.project, (await engine.thread(id)).summary.movedFrom], [summary.project, null]);
});
});

const actions = (folder) => [
  { id: "prep", name: "Préparer", command: "pwd > prepare.txt; sleep 0.2; echo prêt", icon: "play", runAt: "worktree" },
  { id: "rate", name: "Rater", command: "echo la raison; exit 3", icon: "play", runAt: "worktree" },
  { id: "fin", name: "Finir", command: `pwd >> ${folder}/fini.log`, icon: "play", runAt: "settle" },
];

test("the project's commands run in a new worktree before Claude starts, and when its thread is put away", async () => {
  const project = await add(engine.repository);
  await engine.rpc("project.change", { id: project.id, scripts: actions(engine.root) });
  const { id } = await engine.rpc("thread.create", { project: project.id, text: "travail", workspace: { in: "worktree" } });
  const thread = await engine.afterTurns(id, 1);
  const { folder } = thread.summary;
  assert.equal(readFileSync(join(folder, "prepare.txt"), "utf8").trim(), folder);
  const notices = thread.items.filter(({ kind }) => kind === "notice").map(({ text }) => text);
  assert.deepEqual(notices, ["« Préparer » terminé", "« Rater » a échoué (code 3)\nla raison"]);
  const checkout = await engine.create("sur place");
  await engine.afterTurns(checkout, 1);
  await engine.rpc("thread.mark", { id: checkout, settled: true });
  await engine.rpc("thread.mark", { id, settled: true });
  const log = join(engine.root, "fini.log");
  await until(() => existsSync(log), "la commande de fin a tourné");
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [folder]);
});

test("they do not run for an agent that could not run them itself", async () => {
  const project = await add(engine.repository);
  await engine.rpc("project.change", { id: project.id, scripts: actions(engine.root), agentTools: true });
  const parent = await engine.create(`tool start_thread ${JSON.stringify({ prompt: "enfant", workspace: "worktree", branch: "enfant" })}`, { runtimeMode: "acceptEdits" });
  const { requests } = await engine.threadWhere(parent, (thread) => thread.requests.length > 0);
  await engine.rpc("thread.respond", { id: parent, request: requests[0].id, decision: "allow" });
  await engine.afterTurns(parent, 1);
  const child = (await engine.shell()).threads.find(({ startedBy }) => startedBy === parent);
  const { summary } = await engine.afterTurns(child.id, 1);
  assert.ok(existsSync(join(summary.folder, "a.txt")) && !existsSync(join(summary.folder, "prepare.txt")));
  await engine.rpc("project.change", { id: project.id, scripts: [], agentTools: false });
});

test("what a repository offers runs only once the person approved that very text", async () => {
  const folder = join(engine.root, "partage");
  makeRepository(folder);
  const offer = (command) => writeFileSync(join(folder, "t3.json"), JSON.stringify({ scripts: [{ name: "Setup", command, runOnWorktreeCreate: true, async: false }] }));
  offer("touch approuve");
  const project = await add(folder);
  assert.deepEqual(project.scripts, []);
  const start = async (text) => { const { id } = await engine.rpc("thread.create", { project: project.id, text, workspace: { in: "worktree" } }); return (await engine.afterTurns(id, 1)).summary.folder; };
  assert.deepEqual(readdirSync(await start("avant")).includes("approuve"), false);
  const { actions: [action] } = await engine.rpc("project.offeredActions", { id: project.id });
  assert.deepEqual([action.command, action.runAt, action.approved], ["touch approuve", "worktree", false]);
  offer("touch pirate");
  await assert.rejects(engine.rpc("project.approveAction", { id: project.id, action }), /changé/);
  offer("touch approuve");
  await engine.rpc("project.approveAction", { id: project.id, action });
  offer("touch pirate");
  const names = readdirSync(await start("après"));
  assert.deepEqual([names.includes("approuve"), names.includes("pirate")], [true, false]);
  assert.equal((await engine.rpc("project.offeredActions", { id: project.id })).actions[0].approved, false);
});

test("the Mac stays awake while a Claude works, for as long as the engine lives at most, unless told otherwise", async () => {
  const calls = () => (existsSync(caffeinated) ? readFileSync(caffeinated, "utf8").trim().split("\n") : []);
  await engine.rpc("settings.change", { keepAwake: false });
  rmSync(caffeinated, { force: true });
  const id = await engine.create("long");
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  assert.deepEqual(calls(), []);
  await engine.rpc("settings.change", { keepAwake: true });
  await until(() => calls().length === 1);
  assert.equal(calls()[0], `-i -w ${engine.process.pid}`);
  await engine.rpc("thread.interrupt", { id });
});

test("git fetch goes round at the rhythm asked, and never without", async () => {
  const folder = join(engine.root, "suivi");
  execFileSync("git", ["clone", "-q", engine.repository, folder]);
  const project = await add(folder);
  const { id } = await engine.rpc("thread.create", { project: project.id, text: "bonjour", workspace: { in: "checkout" } });
  await engine.afterTurns(id, 1);
  engine.git("commit", "-q", "--allow-empty", "-m", "second");
  const ahead = engine.git("rev-parse", "HEAD").trim();
  const known = () => git(folder, "rev-parse", "origin/main").trim();
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  assert.notEqual(known(), ahead);
  await engine.rpc("settings.change", { gitFetchMinutes: 1 });
  await until(() => known() === ahead, "le dépôt distant est relu");
  assert.deepEqual(said(await engine.thread(id)), ["bonjour", "bonjour"]);
});

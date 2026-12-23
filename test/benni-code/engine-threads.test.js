import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const engine = new EngineUnderTest();
before(() => engine.start());
after(() => engine.end());

const answer = (thread, more) => engine.rpc("thread.respond", { id: thread.summary.id, request: thread.requests[0].id, decision: "allow", ...more });
const asking = (id) => engine.threadWhere(id, ({ requests }) => requests.length > 0);

describe("threads", { concurrency: 5 }, () => {
test("a new thread answers, takes the default settings and learns its context and its login's limits", async () => {
  const id = await engine.create("bonjour");
  const thread = await engine.afterTurns(id, 1);
  assert.deepEqual(said(thread), ["bonjour", "bonjour"]);
  assert.equal(thread.summary.runtimeMode, "auto");
  assert.equal(thread.summary.unread, true);
  assert.deepEqual(thread.mcpServers, [{ name: "faux", status: "connected" }]);
  await engine.threadWhere(id, ({ context }) => context?.maxTokens === 1000);
  const shell = await until(async () => { const value = await engine.shell(); return value.accounts[0].windows.length > 0 && value; });
  assert.deepEqual(shell.accounts[0].windows, [{ id: "five_hour", label: "5 heures", usedPercent: 24, resetsAt: "2027-01-01T00:00:00.000Z" }]);
  assert.equal(shell.accounts[0].email, "essai@exemple.fr");
  assert.equal(shell.models[0].id, "fake");
  assert.equal(shell.threads.find((one) => one.id === id).project, shell.projects.find(({ folder }) => folder === engine.repository).id);
});

test("an approval waits for the person, and both answers reach Claude", async () => {
  const id = await engine.create("run touch x", { runtimeMode: "default" });
  const thread = await asking(id);
  assert.equal(thread.summary.status.for, "approval");
  assert.deepEqual([thread.requests[0].detail, thread.requests[0].canAlways], ["touch x", true]);
  await answer(thread);
  assert.equal(said(await engine.afterTurns(id, 1)).at(-1), "fait");
  await engine.rpc("thread.send", { id, text: "run rm x" });
  await answer(await asking(id), { decision: "deny" });
  assert.equal(said(await engine.afterTurns(id, 2)).at(-1), "refusé");
});

test("a question is answered by the option chosen", async () => {
  const id = await engine.create("ask");
  const thread = await asking(id);
  assert.equal(thread.summary.status.for, "answer");
  await answer(thread, { answers: { "Laquelle ?": "bleu" } });
  assert.equal(said(await engine.afterTurns(id, 1)).at(-1), "bleu");
});

test("accepting a plan leaves plan mode for the mode chosen", async () => {
  const id = await engine.create("plan", { interactionMode: "plan" });
  const thread = await asking(id);
  assert.equal(thread.requests[0].markdown, "1. Faire");
  await answer(thread, { runtimeMode: "acceptEdits" });
  const { summary, ...rest } = await engine.afterTurns(id, 1);
  assert.equal(said({ ...rest }).at(-1), "mode acceptEdits");
  assert.deepEqual([summary.interactionMode, summary.runtimeMode], ["build", "acceptEdits"]);
});

test("messages sent during a turn wait in order; one can be steered into it", async () => {
  const id = await engine.create("long");
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
  await engine.rpc("thread.send", { id, text: "premier" });
  await engine.rpc("thread.send", { id, text: "second" });
  const { queue } = await engine.threadWhere(id, (thread) => thread.queue.length === 2);
  await engine.rpc("thread.queue.steer", { id, message: queue[1].id });
  const thread = await engine.afterTurns(id, 2);
  assert.deepEqual(said(thread), ["long", "second", "entendu : second", "premier", "premier"]);
});

test("an interruption keeps the queue, paused until the person goes on", async () => {
  const id = await engine.create("long");
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
  await engine.rpc("thread.send", { id, text: "gardé" });
  await engine.rpc("thread.interrupt", { id });
  const { queue, summary } = await engine.afterTurns(id, 1);
  assert.equal(summary.status.kind, "idle");
  assert.deepEqual(queue.map(({ text }) => text), ["gardé"]);
  await engine.rpc("thread.queue.steer", { id, message: queue[0].id });
  assert.equal(said(await engine.afterTurns(id, 2)).at(-1), "gardé");
});

test("model, effort and mode change on a running Claude", async () => {
  const id = await engine.create("bonjour");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.configure", { id, model: "fake", effort: "low", runtimeMode: "acceptEdits" });
  const controls = engine.claudeCalls().map(({ control }) => control).filter(Boolean);
  for (const expected of [{ subtype: "set_model", model: "fake" }, { subtype: "apply_flag_settings", settings: { effortLevel: "low" } }, { subtype: "set_permission_mode", mode: "acceptEdits" }]) {
    assert.ok(controls.some((control) => JSON.stringify(control) === JSON.stringify(expected)), JSON.stringify(expected));
  }
  assert.equal((await engine.thread(id)).summary.effort, "low");
});

test("a Claude that crashes leaves a failed thread that says why, and the next message starts another", async () => {
  const id = await engine.create("crash");
  const { summary } = await engine.threadWhere(id, (thread) => thread.summary.status.kind === "failed");
  assert.match(summary.status.message, /panne simulée/);
  await engine.rpc("thread.send", { id, text: "encore" });
  assert.equal(said(await engine.afterTurns(id, 1)).at(-1), "encore");
});

test("a fork shows its parent's conversation, then goes its own way", async () => {
  const id = await engine.create("origine");
  await engine.afterTurns(id, 1);
  const { id: fork } = await engine.rpc("thread.fork", { id });
  assert.deepEqual(said(await engine.thread(fork)), ["origine", "origine"]);
  await engine.rpc("thread.send", { id: fork, text: "ailleurs" });
  const thread = await engine.threadWhere(fork, (value) => said(value).length === 4);
  assert.equal(thread.summary.parent, id);
  assert.deepEqual(said(await engine.thread(id)), ["origine", "origine"]);
  const started = engine.claudeCalls().find(({ args }) => args?.includes(fork));
  assert.ok(started.args.includes("--fork-session"));
});

test("a thread in a worktree works on a branch named after its text, away from the checkout", async () => {
  await engine.rpc("settings.change", { worktreesFolder: join(engine.root, "arbres") });
  const id = await engine.create("Corrige l'été des dates", { workspace: { in: "worktree" } });
  const { summary } = await engine.afterTurns(id, 1);
  assert.equal(summary.folder, join(engine.root, "arbres", "depot", "corrige-l-ete-des-dates"));
  assert.deepEqual([summary.branch, summary.worktree], ["corrige-l-ete-des-dates", true]);
  assert.equal(engine.git("branch", "--show-current").trim(), "main");
  assert.ok(existsSync(join(summary.folder, "a.txt")));
});

test("a session open in another program is shown live, never driven", async () => {
  const id = randomUUID();
  engine.writeSession(id, [{ type: "user", uuid: randomUUID(), message: { role: "user", content: "depuis un terminal" } }]);
  const record = join(engine.configDir, "sessions", `${process.pid}.json`);
  writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: id, status: "busy" }));
  const thread = await engine.threadWhere(id, ({ summary }) => summary.status.kind === "elsewhere");
  assert.equal(thread.summary.status.activity, "working");
  await assert.rejects(engine.rpc("thread.send", { id, text: "non" }), /autre programme/);
  engine.writeSession(id, [{ type: "assistant", uuid: randomUUID(), message: { id: "m1", content: [{ type: "text", text: "suite" }], stop_reason: "end_turn" } }]);
  await engine.threadWhere(id, (value) => said(value).includes("suite"));
  writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: randomUUID(), status: "busy" }));
  const ended = await engine.threadWhere(id, ({ summary }) => summary.status.kind === "idle");
  assert.equal(ended.summary.unread, false, "what ends in another program is no news here");
  assert.ok(!engine.claudeCalls().some(({ args }) => args?.includes(id)));
});

test("marks stay beside the session: title, pin, settled, archive", async () => {
  const id = await engine.create("à ranger");
  await engine.afterTurns(id, 1);
  const summary = async () => (await engine.thread(id)).summary;
  await engine.rpc("thread.mark", { id, title: "Rangé", pinned: true, read: true });
  assert.deepEqual([(await summary()).title, Boolean((await summary()).pinnedAt), (await summary()).unread], ["Rangé", true, false]);
  await engine.rpc("thread.mark", { id, pinned: false, settled: true });
  assert.ok((await summary()).settledAt);
  await engine.rpc("thread.send", { id, text: "reprise" });
  await engine.afterTurns(id, 2);
  assert.equal((await summary()).settledAt, null);
  await engine.rpc("thread.mark", { id, archived: true });
  assert.ok(!(await engine.shell()).threads.some((thread) => thread.id === id));
  assert.ok((await engine.rpc("thread.archived")).threads.some((thread) => thread.id === id));
  await assert.rejects(engine.rpc("thread.send", { id, text: "non" }), /archivé/);
});

test("search finds a thread by its title and by what was said in it", async () => {
  const id = await engine.create("les Girafes mangent des feuilles");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.mark", { id, title: "Zoologie" });
  const found = async (query) => (await engine.rpc("thread.search", { query })).threads.map((thread) => thread.id);
  assert.deepEqual(await found("zoolog"), [id]);
  await until(async () => (await found("girafes")).includes(id), "le contenu est trouvé");
  assert.deepEqual(await found("introuvable"), []);
});

test("a long conversation shows its end, and its beginning on demand", async () => {
  const id = randomUUID();
  const lines = Array.from({ length: 250 }, (_, index) => ({ type: "user", uuid: randomUUID(), message: { role: "user", content: `message ${index}` } }));
  engine.writeSession(id, lines);
  const thread = await engine.threadWhere(id, ({ order }) => order.length > 0);
  assert.equal(thread.order.length, 200);
  assert.equal(thread.hasOlder, true);
  const seen = await engine.topic(`thread:${id}`);
  const { epoch } = await engine.rpc("engine.about");
  await engine.rpc("thread.older", { id });
  const next = (await engine.post("/sync", { epoch, topics: { [`thread:${id}`]: seen.rev } })).topics[`thread:${id}`].value;
  assert.deepEqual([next.order.length, next.items.length, next.hasOlder], [250, 50, false]);
  assert.equal(readFileSync(engine.log, "utf8").includes(id), false);
});

test("a sub-agent's request says who asks, outlives the turn, and gets its own answer", async () => {
  const id = await engine.create("agent touch y");
  const thread = await asking(id);
  const [subagent] = thread.subagents;
  assert.equal(thread.requests[0].subagent, subagent.id);
  assert.deepEqual([thread.totals.turns, thread.summary.status.kind], [1, "waiting"]);
  await answer(thread, { decision: "deny" });
  await engine.threadWhere(id, ({ subagents }) => subagents[0].state === "done");
  assert.deepEqual(engine.claudeCalls().find(({ agent }) => agent === "touch y"), { agent: "touch y", behavior: "deny" });
});

test("a running sub-agent can be stopped alone", async () => {
  const id = await engine.create("agent sleep");
  const { subagents } = await asking(id);
  await engine.rpc("thread.stopSubagent", { id, subagent: subagents[0].id });
  await engine.threadWhere(id, (thread) => thread.subagents[0].state === "failed");
  await assert.rejects(engine.rpc("thread.stopSubagent", { id, subagent: subagents[0].id }), /ne tourne plus/);
});

test("a queued message can be rewritten before Claude reads it", async () => {
  const id = await engine.create("long");
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
  await engine.rpc("thread.send", { id, text: "brouillon" });
  const { queue } = await engine.threadWhere(id, (thread) => thread.queue.length === 1);
  await engine.rpc("thread.queue.edit", { id, message: queue[0].id, text: "au propre" });
  await engine.rpc("thread.queue.steer", { id, message: queue[0].id });
  assert.equal(said(await engine.afterTurns(id, 1)).at(-1), "entendu : au propre");
});

const threeTurns = async () => {
  const id = await engine.create("un");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.send", { id, text: "deux" });
  await engine.afterTurns(id, 2);
  await engine.rpc("thread.send", { id, text: "trois" });
  return engine.afterTurns(id, 3);
};
const itemSaying = ({ items }, kind, text) => items.find((item) => item.kind === kind && (item.markdown ?? item.text) === text).id;

test("a fork taken at an answer knows nothing of what followed", async () => {
  const thread = await threeTurns();
  const { id } = await engine.rpc("thread.fork", { id: thread.summary.id, at: itemSaying(thread, "assistant", "deux") });
  assert.deepEqual(said(await engine.thread(id)), ["un", "un", "deux", "deux"]);
  await engine.rpc("thread.send", { id, text: "ailleurs" });
  await engine.threadWhere(id, (value) => said(value).includes("ailleurs") && value.summary.status.kind === "idle");
  const { args } = engine.claudeCalls().find((call) => call.args?.includes(id));
  assert.ok(args.includes("--resume-session-at") && args.includes("--fork-session"));
});

test("a rewind drops a message and what followed, also once read again from the transcript", async () => {
  const thread = await threeTurns();
  const { id } = thread.summary;
  await assert.rejects(engine.rpc("thread.rewind", { id, message: itemSaying(thread, "user", "un") }), /premier message/);
  await assert.rejects(engine.rpc("thread.rewind", { id, message: itemSaying(thread, "user", "deux"), files: true }), /worktree/);
  await engine.rpc("thread.rewind", { id, message: itemSaying(thread, "user", "deux") });
  assert.deepEqual(said(await engine.thread(id)), ["un", "un"]);
  await engine.rpc("thread.send", { id, text: "autrement" });
  const after = await engine.threadWhere(id, (value) => said(value).length === 4 && value.summary.status.kind === "idle");
  assert.deepEqual(said(after), ["un", "un", "autrement", "autrement"]);
  const { id: copy } = await engine.rpc("thread.fork", { id });
  assert.deepEqual(said(await engine.thread(copy)), ["un", "un", "autrement", "autrement"]);
});

test("the patch of a turn holds the edits of that turn", async () => {
  const id = await engine.create("edit");
  const { items } = await engine.afterTurns(id, 1);
  const { patch } = await engine.rpc("thread.turnDiff", { id, turn: items.at(-1).turn });
  assert.equal(patch, "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,1 +1,1 @@\n-un\n+deux\n");
});

test("a deleted thread leaves the app, its transcript stays", async () => {
  const id = await engine.create("à supprimer");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.delete", { id });
  assert.ok(!(await engine.shell()).threads.some((thread) => thread.id === id));
  assert.match((await engine.topic(`thread:${id}`)).error, /inconnu/);
  assert.ok(existsSync(engine.writeSession(id, [])));
  assert.match(readFileSync(engine.writeSession(id, []), "utf8"), /à supprimer/);
});

test("fast mode is refused for a model that has none", async () => {
  const id = await engine.create("bonjour", { model: "fake" });
  await engine.afterTurns(id, 1);
  await assert.rejects(engine.rpc("thread.configure", { id, fast: true }), /mode rapide/);
});

test("a new thread is named after its first message", async () => {
  const id = await engine.create("range les factures");
  await engine.threadWhere(id, ({ summary }) => summary.title === "Titre : range les factures");
});
});

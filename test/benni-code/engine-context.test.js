// What a thread's Claude carries from one turn to the next: its context, cleared or compacted, the work it left
// running, the next message it suggests, the model it falls back to.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const engine = new EngineUnderTest();
before(() => engine.start({ BENNI_ENGINE_BEAT_MS: "50", BENNI_ENGINE_RIVAL_MS: "10", BENNI_ENGINE_MINUTE_MS: "20" }));
after(() => engine.end());

const argsOf = (id) => engine.claudeCalls().filter(({ args }) => args?.includes(id)).map(({ args }) => args);
const threadIds = async () => (await engine.shell()).threads.map(({ id }) => id);
const cleared = "Contexte vidé : Claude ne voit plus ce qui précède";

test("clearing the context keeps the thread, and Claude starts again knowing nothing", async () => {
  const id = await engine.create("avant");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.send", { id, text: "/clear" });
  assert.deepEqual(said(await engine.thread(id)), ["avant", "avant", cleared]);
  assert.equal((await engine.thread(id)).context, null);
  await assert.rejects(engine.rpc("thread.clear", { id }), /déjà vide/);
  await engine.rpc("thread.send", { id, text: "après" });
  assert.deepEqual(said(await engine.afterTurns(id, 2)), ["avant", "avant", cleared, "après", "après"]);
  const next = engine.claudeCalls().findLast(({ args }) => args && !args.includes("--no-session-persistence")).args;
  assert.ok(!next.includes("--resume") && !next.includes(id));
  const session = next[next.indexOf("--session-id") + 1];
  assert.ok(!(await threadIds()).includes(session), "its new session is no thread of its own");

  await assert.rejects(engine.rpc("thread.rewind", { id, message: (await engine.thread(id)).items.find(({ text }) => text === "après").id }), /premier message/);
  const { id: fork } = await engine.rpc("thread.fork", { id });
  assert.deepEqual(said(await engine.thread(fork)), ["après", "après"]);
  await engine.rpc("thread.stop", { id });
  await engine.stop();
  await engine.start({ BENNI_ENGINE_BEAT_MS: "50", BENNI_ENGINE_RIVAL_MS: "10", BENNI_ENGINE_MINUTE_MS: "20" });
  assert.deepEqual(said(await engine.threadWhere(id, ({ items }) => items.length > 4)), ["avant", "avant", cleared, "après", "après"]);
  await engine.rpc("thread.send", { id, text: "encore" });
  await engine.threadWhere(id, (thread) => said(thread).length === 7 && thread.summary.status.kind === "idle");
  assert.equal(argsOf(session).at(-1)[argsOf(session).at(-1).indexOf("--resume") + 1], session);
  await until(async () => (await engine.rpc("thread.search", { query: "encore" })).threads.some((thread) => thread.id === id), "ce qui suit se cherche aussi");
  await engine.rpc("thread.delete", { id });
  assert.ok(!(await threadIds()).some((one) => one === session || one === id));
});

test("a context is not cleared under a Claude at work", async () => {
  const id = await engine.create("long");
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
  await assert.rejects(engine.rpc("thread.send", { id, text: "/clear" }), /travaille/);
  await engine.rpc("thread.interrupt", { id });
});

test("work left in the background is listed with its output, stopped alone, and over with its Claude", async () => {
  const id = await engine.create("background npm run dev");
  const thread = await engine.afterTurns(id, 1);
  const [work] = thread.background;
  assert.deepEqual([work.kind, work.command, work.state], ["shell", "npm run dev", "running"]);
  assert.deepEqual(await engine.rpc("thread.background.output", { id, work: work.id }), { text: "prêt\nsur le port 3000\n", leftOut: 0 });
  await engine.rpc("thread.background.stop", { id, work: work.id });
  const stopped = await engine.threadWhere(id, ({ background }) => background[0].state !== "running");
  assert.equal(stopped.background[0].state, "stopped");
  await assert.rejects(engine.rpc("thread.background.stop", { id, work: work.id }), /ne tourne plus/);
  await assert.rejects(engine.rpc("thread.background.output", { id, work: "../../secret" }), /inconnu/i);
  await engine.rpc("thread.send", { id, text: "background tail -f journal" });
  await engine.threadWhere(id, ({ background }) => background.some(({ state }) => state === "running"));
  await engine.rpc("thread.stop", { id });
  assert.ok((await engine.thread(id)).background.every(({ state }) => state === "stopped"));
});

test("the next message is suggested when the person wants it, until something is said", async () => {
  const before = await engine.create("sans");
  assert.equal((await engine.afterTurns(before, 1)).suggestion, null);
  assert.ok(!argsOf(before)[0].includes("--prompt-suggestions"));
  await engine.rpc("settings.change", { suggestNextMessage: true, fallbackModel: "autre" });
  const id = await engine.create("avec", { model: "fake" });
  assert.equal((await engine.threadWhere(id, ({ suggestion }) => suggestion)).suggestion, "Et après avec ?");
  const [args] = argsOf(id);
  assert.equal(args[args.indexOf("--fallback-model") + 1], "autre");
  await engine.rpc("thread.send", { id, text: "long" });
  assert.equal((await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working")).suggestion, null);
  await engine.rpc("thread.interrupt", { id });
  const same = await engine.create("même", { model: "autre" });
  await engine.afterTurns(same, 1);
  assert.ok(!argsOf(same)[0].includes("--fallback-model"));
  await engine.rpc("settings.change", { suggestNextMessage: false, fallbackModel: null });
});

test("a long thread at rest is compacted once, only when the person asked for it", async () => {
  const compactions = () => engine.claudeCalls().filter(({ heard }) => heard === "/compact").length;
  const long = await engine.create("contexte 300000");
  const short = await engine.create("contexte 1000");
  await engine.threadWhere(long, ({ context }) => context?.usedTokens === 300000);
  await engine.threadWhere(short, ({ context }) => context?.usedTokens === 1000);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(compactions(), 0);
  await engine.rpc("settings.change", { compactIdleAfterMinutes: 5 });
  await engine.rpc("thread.mark", { id: long, read: true });
  await engine.threadWhere(long, ({ context }) => context?.usedTokens < 300000);
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  assert.equal(compactions(), 1);
  assert.equal((await engine.thread(long)).summary.unread, false, "nothing new for the person to read");
  await engine.rpc("settings.change", { compactIdleAfterMinutes: null });
});

test("what a thread used counts what came before its context was cleared", async () => {
  const id = await engine.create("un");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.clear", { id });
  await engine.rpc("thread.send", { id, text: "deux" });
  await engine.afterTurns(id, 2);
  await engine.rpc("usage.summary", { days: 1, refresh: true });
  await until(async () => (await engine.rpc("usage.thread", { id })).totals.messages === 2, "deux messages comptés");
  const { threads } = await engine.rpc("usage.threads", { days: 1 });
  assert.equal(threads.find(({ thread }) => thread === id).messages, 2);
});

// A message said is a message heard, or one that waits in the queue: Claudes that leave slowly, that do not
// start, or that are stopped before they read it. Real engine, fake Claude.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const texts = (queue) => queue.map(({ text }) => text);

describe("a Claude that takes time to leave, or does not start", () => {
  const engine = new EngineUnderTest();
  const broken = join(engine.root, "claude-en-panne");
  const hook = join(engine.repository, ".git/hooks/post-checkout");
  const heard = () => engine.claudeCalls().filter((call) => call.heard).map((call) => call.heard);
  const launched = (id) => engine.claudeCalls().filter(({ args }) => args?.includes(id));
  const env = { FAKE_LEAVE_MS: "700", FAKE_BROKEN: broken };
  const savedAs = (id) => readFileSync(join(engine.state, "threads", `${id}.json`), "utf8");

  before(async () => {
    await engine.start(env);
    await engine.rpc("settings.change", { worktreesFolder: join(engine.root, "arbres") });
  });
  after(() => engine.end());

  test("a message sent while Claude is leaving is heard by the next one", async () => {
    const id = await engine.create("un");
    await engine.afterTurns(id, 1);
    const stopping = engine.rpc("thread.stop", { id });
    await pause(100);
    await engine.rpc("thread.send", { id, text: "message important" });
    await stopping;
    const thread = await engine.threadWhere(id, (value) => said(value).length === 4 && value.summary.status.kind === "idle");
    assert.deepEqual([said(thread), thread.queue], [["un", "un", "message important", "message important"], []]);
  });

  test("stopped at work, a thread hears what is written right after", async () => {
    const id = await engine.create("long");
    await engine.threadWhere(id, ({ summary }) => summary.status.kind === "working");
    const stopping = engine.rpc("thread.stop", { id });
    await Promise.all([stopping, engine.rpc("thread.send", { id, text: "la suite" })]);
    const thread = await engine.threadWhere(id, (value) => said(value).filter((text) => text === "la suite").length === 2 && value.summary.status.kind === "idle");
    assert.deepEqual(thread.queue, []);
  });

  test("a message no Claude could start for goes back to the queue, first in line and on disk", async () => {
    const id = await engine.create("un");
    await engine.afterTurns(id, 1);
    await engine.rpc("thread.stop", { id });
    writeFileSync(broken, "");
    await engine.rpc("thread.send", { id, text: "à garder" });
    const failed = await engine.threadWhere(id, ({ summary }) => summary.status.kind === "failed");
    assert.match(failed.summary.status.message, /lancement impossible/);
    assert.deepEqual([texts(failed.queue), failed.queue[0].undelivered, said(failed).includes("à garder")], [["à garder"], true, false]);
    assert.match(savedAs(id), /à garder/);
    rmSync(broken);
    await engine.rpc("thread.send", { id, text: "puis ceci" });
    const thread = await engine.threadWhere(id, (value) => said(value).at(-1) === "puis ceci" && value.queue.length === 0 && value.summary.status.kind === "idle");
    assert.deepEqual(said(thread).slice(-4), ["à garder", "à garder", "puis ceci", "puis ceci"]);
  });

  test("a new thread whose start fails stays listed with its prompt, also for the next engine", async () => {
    const text = `${"Une longue consigne. ".repeat(20)}FIN`;
    const id = await engine.create(text, { workspace: { in: "worktree", base: "origin/branche-disparue" } });
    await engine.threadWhere(id, ({ summary }) => summary.status.kind === "failed");
    assert.match(savedAs(id), /FIN/);
    await engine.stop("SIGKILL");
    await engine.start(env);
    assert.ok((await engine.shell()).threads.some((thread) => thread.id === id && thread.queued === 1));
    assert.deepEqual(texts((await engine.thread(id)).queue), [text]);
  });

  test("an engine that dies while a thread starts gives its prompt back to the next one", async () => {
    // The worktree is being made for as long as this file is there, however slow the machine.
    const isMaking = join(engine.root, "arbre-en-cours");
    writeFileSync(isMaking, "");
    writeFileSync(hook, `#!/bin/sh\nwhile [ -e ${isMaking} ]; do sleep 0.1; done\n`, { mode: 0o755 });
    const id = await engine.create("avant la panne", { workspace: { in: "worktree" } });
    await pause(1500);
    await engine.stop("SIGKILL");
    rmSync(isMaking);
    await engine.start(env);
    const { queue: [message] } = await engine.thread(id);
    assert.equal(message.text, "avant la panne");
    // The Claude left behind had read it: it is in the conversation, no longer in the queue.
    engine.writeSession(id, [{ type: "user", uuid: message.id, message: { role: "user", content: message.text } }]);
    const { queue } = await engine.threadWhere(id, (thread) => said(thread).includes("avant la panne"));
    assert.deepEqual(queue, []);
    rmSync(hook);
  });

  test("deleted while its worktree is made, a thread starts no Claude", async () => {
    writeFileSync(hook, `#!/bin/sh\nsleep 1\ntouch ${join(engine.root, "arbre-fait")}\n`, { mode: 0o755 });
    const id = await engine.create("travail effacé", { workspace: { in: "worktree" }, runtimeMode: "bypassPermissions" });
    await pause(200);
    await engine.rpc("thread.delete", { id });
    await until(() => existsSync(join(engine.root, "arbre-fait")), "le worktree est fait");
    await pause(500);
    assert.deepEqual([launched(id), heard().includes("travail effacé")], [[], false]);
    assert.ok(!(await engine.shell()).threads.some((thread) => thread.id === id));
    rmSync(hook);
  });

  test("stopped while its worktree is made, a thread keeps its message and starts once, in one worktree, when asked", async () => {
    writeFileSync(hook, "#!/bin/sh\nsleep 1\n", { mode: 0o755 });
    const id = await engine.create("travail retenu", { workspace: { in: "worktree" } });
    await pause(200);
    await engine.rpc("thread.stop", { id });
    const { queue, summary } = await engine.thread(id);
    assert.deepEqual([texts(queue), summary.status.kind, launched(id)], [["travail retenu"], "idle", []]);
    await engine.rpc("thread.queue.steer", { id, message: queue[0].id });
    const { summary: { branch } } = await engine.afterTurns(id, 1);
    assert.equal(branch, "travail-retenu");
    assert.equal(launched(id).length, 1);
    assert.equal(engine.git("branch", "--list", "travail-retenu*").trim().split("\n").length, 1);
    rmSync(hook);
  });

  test("a Claude just started is stopped before it reads its message", async () => {
    const id = await engine.create("un");
    await engine.afterTurns(id, 1);
    const sending = engine.rpc("thread.send", { id, text: "long" });
    await engine.rpc("thread.delete", { id });
    await sending.catch(() => {});
    const { pid } = launched(id).at(-1);
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, "Claude est parti");
  });
});

describe("a Claude that reads its messages late", () => {
  const engine = new EngineUnderTest();
  before(() => engine.start({ FAKE_HEAR_MS: "600" }));
  after(() => engine.end());

  test("interrupted before it is read, a message goes back to the queue and is not read after all", async () => {
    const id = await engine.create("un");
    await engine.afterTurns(id, 1);
    await engine.rpc("thread.send", { id, text: "ne lis pas" });
    await engine.rpc("thread.interrupt", { id });
    const { queue, summary } = await engine.thread(id);
    assert.deepEqual([texts(queue), summary.status.kind], [["ne lis pas"], "idle"]);
    await pause(900);
    assert.ok(!engine.claudeCalls().some((call) => call.heard === "ne lis pas"));
    assert.deepEqual(said(await engine.thread(id)), ["un", "un"]);
    await engine.rpc("thread.queue.steer", { id, message: queue[0].id });
    assert.deepEqual(said(await engine.afterTurns(id, 2)).slice(-2), ["ne lis pas", "ne lis pas"], "sent after all, it is read");
  });
});

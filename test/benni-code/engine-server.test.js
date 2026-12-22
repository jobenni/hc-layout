import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const SLOW_SOCKET = new URL("./engine-slow-socket.js", import.meta.url).href;

const engine = new EngineUnderTest();
before(() => engine.start());
after(() => engine.end());

test("the socket and its folder are the person's alone", () => {
  assert.equal(statSync(engine.socket).mode & 0o777, 0o600);
  assert.equal(statSync(engine.state).mode & 0o777, 0o700);
});

test("a second start leaves at once and the first goes on", async () => {
  const { pid } = await engine.rpc("engine.about");
  const second = engine.spawn();
  assert.equal(await new Promise((resolve) => { second.once("exit", resolve); }), 0);
  assert.equal((await engine.rpc("engine.about")).pid, pid);
});

test("of two engines started at the same instant, exactly one stays and answers", async (t) => {
  const raced = new EngineUnderTest();
  const env = { NODE_OPTIONS: `--import ${SLOW_SOCKET}` };
  const both = [raced.spawn(env), raced.spawn(env)];
  t.after(async () => {
    const left = both.filter(({ exitCode }) => exitCode === null).map((child) => new Promise((resolve) => { child.once("exit", resolve); child.kill(); }));
    await Promise.all(left);
    await raced.end();
  });
  const alive = () => both.filter(({ exitCode }) => exitCode === null);
  await until(() => alive().length === 1, "l'un des deux s'en va");
  assert.equal((await raced.rpc("engine.about")).pid, alive()[0].pid);
});

test("a bad request gets an error, never a dead engine", async () => {
  assert.match((await engine.post("/rpc/thread.send", "{pas du json", { raw: true })).error, /JSON/);
  assert.match((await engine.post("/rpc/rien.du.tout", {})).error, /Méthode inconnue/);
  assert.match((await engine.post("/rpc/thread.send", { id: "inconnu", text: "x" })).error, /Thread inconnu/);
  assert.match((await engine.topic("thread:inconnu")).error, /Thread inconnu/);
  assert.match((await engine.topic("nimporte")).error, /Sujet inconnu/);
  assert.ok((await engine.rpc("engine.about")).pid);
});

test("a held request answers as soon as its topic moves, not before", async () => {
  await engine.shell();
  const { epoch } = await engine.rpc("engine.about");
  const { rev } = await engine.topic("shell");
  const held = engine.post("/sync", { epoch, topics: { shell: rev } });
  let answered = false;
  held.then(() => { answered = true; });
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.equal(answered, false);
  await engine.rpc("settings.change", { settleAfterDays: 3 });
  const { topics } = await held;
  assert.equal(topics.shell.value.settings.settleAfterDays, 3);
});

test("after a crash, a new engine replaces the stale socket and resumes the thread", async () => {
  const id = await engine.create("avant");
  await engine.afterTurns(id, 1);
  await engine.stop("SIGKILL");
  assert.ok(existsSync(engine.socket));
  await engine.start();
  assert.deepEqual(said(await until(() => engine.thread(id))), ["avant", "avant"]);
  await engine.threadWhere(id, ({ summary }) => summary.status.kind === "idle");
  await engine.rpc("thread.send", { id, text: "après" });
  const thread = await engine.threadWhere(id, (value) => said(value).length === 4 && said(value).at(-1) !== "");
  assert.deepEqual(said(thread), ["avant", "avant", "après", "après"]);
  assert.ok(engine.claudeCalls().some(({ args }) => args?.includes("--resume") && args.includes(id)));
});

test("an idle Claude is stopped, and the next message resumes its session", async () => {
  const id = await engine.create("avant");
  await engine.afterTurns(id, 1);
  await engine.rpc("thread.stop", { id });
  await engine.rpc("thread.send", { id, text: "après" });
  const thread = await engine.threadWhere(id, (value) => said(value).length === 4 && said(value).at(-1) !== "");
  assert.deepEqual(said(thread), ["avant", "avant", "après", "après"]);
});

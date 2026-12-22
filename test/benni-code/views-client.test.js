// The way to the engine when things go wrong: an older engine, one that is slow to start, requests that are cut.

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { click, context, eventually, find, host, shortFolder, textOf } from "./views-host.js";
import { fakeEngine } from "./fake-engine.js";

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { shownThread } = await import("../../mods/benni-code/client-navigation.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SidebarScreen } = await import("../../mods/benni-code/views/sidebar.js");
const { ThreadRow } = await import("../../mods/benni-code/views/sidebar-row.js");

const folder = shortFolder("client");
const slow = shortFolder("client-slow");
let engine, silent;
/** An engine that takes every request and answers when it is told to. */
const held = [];
before(async () => {
  engine = await fakeEngine(folder);
  mkdirSync(slow, { recursive: true });
  silent = createServer((incoming, outgoing) => { incoming.resume(); held.push(() => outgoing.end(JSON.stringify({ ok: true, result: null }))); });
  await new Promise((resolve) => silent.listen(`${slow}/engine.sock`, resolve));
});
after(async () => {
  engine.close();
  silent.closeAllConnections();
  silent.close();
  await Promise.all([folder, slow].map((one) => rm(one, { recursive: true, force: true })));
  setTimeout(() => process.exit(), 50).unref();
});
const mount = (Screen, home) => { const screen = new Screen(new EngineClient({ engine: home }, {})); screen.init(context()); return screen; };
const says = (screen) => textOf(screen.render(context())).join("\n");

test("an engine older than these screens still shows its threads: a topic it does not know changes nothing", async () => {
  const client = new EngineClient({ engine: folder }, {});
  await client.rpc("fake.forgetTopic", { topic: "clones" });
  const sidebar = mount(SidebarScreen, folder);
  await eventually(() => says(sidebar).includes("Ajouter la recherche par patient"), "the threads");
  assert.equal(sidebar.engine.problem, null);
  assert.deepEqual(sidebar.clones, []);
  sidebar.engine.stop();
});

test("a first answer that does not come is told, in the list and in the conversation", async () => {
  const sidebar = mount(SidebarScreen, slow);
  assert.ok(!says(sidebar).includes("J'attends"), "nothing to say at once");
  await eventually(() => says(sidebar).includes("J'attends la première réponse du moteur depuis"), "the words");
  const drawnBefore = host.shown;
  await eventually(() => host.shown > drawnBefore, "the wait to be counted on screen");
  sidebar.engine.stop();
  const { goTo } = await import("../../mods/benni-code/client-navigation.js");
  goTo({ kind: "thread", id: "t-idle" });
  const chat = mount(ChatScreen, slow);
  await eventually(() => says(chat).includes("J'attends la première réponse du moteur"), "the words in the conversation");
  chat.engine.stop();
});

test("a row that cannot be drawn keeps its title and opens its thread, and the others are whole", async () => {
  const sidebar = mount(SidebarScreen, folder);
  await eventually(() => says(sidebar).includes("Ajouter la recherche par patient"), "the threads");
  const row = sidebar.rows.get("t-done").view;
  row.set_props({ ...sidebar.rows.get("t-done").facts, details: undefined, engine: sidebar.engine, list: sidebar });
  const text = says(sidebar);
  assert.ok(text.includes("Ajouter la recherche par patient") && text.includes("Choisir le format des exports comptables") && text.includes("feat/exports"));
  click(find(row.view.render(), "thread-t-done"));
  assert.equal(shownThread(), "t-done");
  assert.ok(sidebar.groups.flatMap(({ threads }) => threads).length > 5);
  sidebar.engine.stop();
  assert.equal(typeof ThreadRow, "function");
});

const left = (home) => readdirSync(`${home}/outbox`).filter((name) => name.endsWith(".json"));

test("a request's file goes with its answer, even when who asked is gone, and old ones are swept", async () => {
  mkdirSync(`${slow}/outbox`, { recursive: true });
  for (const [name, minutes] of [["vieux", 90], ["recent", 5]]) {
    writeFileSync(`${slow}/outbox/${name}.json`, "{}");
    utimesSync(`${slow}/outbox/${name}.json`, new Date(), new Date(Date.now() - minutes * 60000));
  }
  const client = new EngineClient({ engine: slow }, {});
  held.length = 0;
  const asked = client.rpc("thread.mark", { id: "x" });
  await eventually(() => held.length === 1, "the request to arrive");
  assert.ok(!left(slow).includes("vieux.json") && left(slow).includes("recent.json"), "only the old one is swept");
  assert.equal(left(slow).length, 2);
  // What a closed copy leaves: nobody waits for the answer, and only the request's own process goes on.
  asked.catch(() => {});
  held.shift()();
  await eventually(() => left(slow).length === 1, "the file to go");
  await asked;
});

test("the request's own process deletes the file, with nobody to do it in its place", async () => {
  const { sendFileCommand } = await import("../../mods/benni-code/client.js");
  writeFileSync(`${slow}/outbox/seul.json`, "{}");
  held.length = 0;
  const [command, args] = sendFileCommand(`${slow}/outbox/seul.json`, ["-sS", "--max-time", "20", "--unix-socket", `${slow}/engine.sock`, "http://engine/rpc/x"]);
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.unref();
  await eventually(() => held.length === 1, "the request to arrive");
  assert.ok(existsSync(`${slow}/outbox/seul.json`));
  held.shift()();
  await eventually(() => !existsSync(`${slow}/outbox/seul.json`), "the file to go");
});

test("the engine's key is sent from its file, the present one after a change, and an engine without one is still asked", async () => {
  const keys = [];
  const other = createServer((incoming, outgoing) => { keys.push(incoming.headers["x-benni-key"] ?? null); incoming.resume(); outgoing.end(JSON.stringify({ ok: true, result: null })); });
  const home = shortFolder("client-key");
  mkdirSync(home, { recursive: true });
  await new Promise((resolve) => other.listen(`${home}/engine.sock`, resolve));
  const client = new EngineClient({ engine: home }, {});
  await client.rpc("engine.about");
  writeFileSync(`${home}/engine-key`, "x-benni-key: premiere\n", { mode: 0o600 });
  await client.rpc("engine.about");
  writeFileSync(`${home}/engine-key`, "x-benni-key: seconde\n", { mode: 0o600 });
  await client.rpc("engine.about");
  assert.deepEqual(keys, [null, "premiere", "seconde"]);
  keys.length = 0;
  const together = new EngineClient({ engine: home }, {});
  await Promise.all([together.rpc("engine.about"), together.rpc("engine.about"), together.rpc("engine.about")]);
  assert.deepEqual(keys, ["seconde", "seconde", "seconde"], "requests that leave together all have it");
  other.closeAllConnections();
  other.close();
  await rm(home, { recursive: true, force: true });
});

test("an engine older than its files is replaced at the first quiet moment, not given up on because requests are under way", async () => {
  const home = shortFolder("client-renew");
  const engineFiles = `${home}/mods/benni-code/engine`;
  mkdirSync(engineFiles, { recursive: true });
  const asked = [];
  const waiting = [];
  const old = createServer((incoming, outgoing) => {
    incoming.resume();
    asked.push(incoming.url);
    if (incoming.url === "/rpc/git.status") return void waiting.push(() => outgoing.end(JSON.stringify({ ok: true, result: null })));
    outgoing.end(JSON.stringify(incoming.url === "/sync" ? { epoch: "e", topics: { shell: { rev: 1, full: true, value: { threads: [] } } } } : { ok: true, result: null }));
  });
  await new Promise((resolve) => old.listen(`${home}/engine.sock`, resolve));
  writeFileSync(`${engineFiles}/server.js`, "");
  utimesSync(`${engineFiles}/server.js`, new Date(), new Date(Date.now() + 60000));
  const homeBefore = host.home;
  host.home = home;
  const client = new EngineClient({ engine: home }, {});
  Object.defineProperty(client, "shell", { value: { threads: [] } });
  const underWay = client.rpc("git.status", { folder: "/x" });
  await eventually(() => waiting.length === 1, "the request to be under way");
  client.renewOldEngine(context(), Date.now() + 3600000);
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.ok(!asked.includes("/rpc/engine.stop"), "never under a request");
  waiting.shift()();
  await underWay;
  await eventually(() => asked.includes("/rpc/engine.stop"), "the old engine to be asked to leave");
  host.home = homeBefore;
  old.closeAllConnections();
  old.close();
  await rm(home, { recursive: true, force: true });
});

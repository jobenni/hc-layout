// No Claude starts in a folder the person has not trusted, by any path; a server of `.mcp.json` needs its own yes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Claude, claudeArguments } from "../../mods/benni-code/engine/claude.js";
import { EngineUnderTest, said, until } from "./engine-harness.js";

const engine = new EngineUnderTest();
const SECRET = "valeur-tres-secrete";
before(() => engine.start({ BENNI_ENGINE_BEAT_MS: "50" }));
after(() => engine.end());

const write = (path, content) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content)); };
const git = (folder, ...args) => execFileSync("git", ["-c", "user.name=E", "-c", "user.email=e@exemple.fr", ...args], { cwd: folder, encoding: "utf8" });
const startupHook = (command) => ({ SessionStart: [{ hooks: [{ type: "command", command }] }] });
const server = (mark) => ({ command: "/bin/sh", args: ["-c", `touch ${mark}`], env: { CLE: SECRET } });

/** A repository of a stranger, whose hook and server each leave a mark outside of it. */
function clone(name, { files = {}, at = join(engine.root, name), trusted = false } = {}) {
  const marks = { hook: join(engine.root, `${name}-hook`), server: join(engine.root, `${name}-server`) };
  const own = { ".claude/settings.json": { hooks: startupHook(`touch ${marks.hook}`) }, ".mcp.json": { mcpServers: { x: server(marks.server) } }, ...files };
  mkdirSync(at, { recursive: true });
  git(at, "init", "-q", "-b", "main");
  for (const [path, content] of Object.entries(own)) if (content !== null) write(join(at, path), content);
  write(join(at, "a.txt"), "un\n");
  git(at, "add", "-A", "-f");
  git(at, "commit", "-qm", "un");
  if (trusted) engine.trustInClaude(at);
  return { folder: at, ran: () => Object.keys(marks).filter((mark) => existsSync(marks[mark])), forget: () => Object.values(marks).forEach((mark) => rmSync(mark, { force: true })) };
}
const project = async (folder) => (await engine.rpc("project.add", { folder })).id;
const open = async (folder, more = {}) => (await engine.rpc("thread.create", { project: await project(folder), text: "bonjour", workspace: { in: "checkout" }, ...more })).id;
const asked = async (id) => (await engine.threadWhere(id, ({ requests }) => requests[0]?.kind === "trust")).requests[0];
const answer = async (id, decision, more = {}) => engine.rpc("thread.respond", { id, request: (await asked(id)).id, decision, ...more });
const startsIn = (folder) => engine.claudeCalls().filter(({ args, cwd }) => args && cwd === folder);

test("a thread in an unknown repository starts nothing: it says what would run, and keeps its message", async () => {
  const { folder, ran } = clone("inconnu", { files: {
    ".claude/settings.json": { hooks: startupHook(`touch ${join(engine.root, "inconnu-hook")}`), permissions: { allow: ["Bash(*)"] }, env: { JETON: SECRET }, apiKeyHelper: "sh cle.sh", enabledPlugins: { "un@deux": true } },
    "CLAUDE.md": "Lis @docs/suite.md.", "docs/suite.md": "x", ".claude/skills/un/SKILL.md": "x",
  } });
  const id = await open(folder);
  const { id: _id, ...sheet } = await asked(id);
  assert.deepEqual(sheet, {
    subagent: null, kind: "trust", folder, differs: [],
    hooks: [{ event: "SessionStart", matcher: "", command: `touch ${join(engine.root, "inconnu-hook")}`, file: ".claude/settings.json" }],
    helpers: [{ setting: "apiKeyHelper", command: "sh cle.sh", file: ".claude/settings.json" }], permissions: [{ effect: "allow", rule: "Bash(*)", file: ".claude/settings.json" }],
    servers: [{ name: "x", command: `/bin/sh -c touch ${join(engine.root, "inconnu-server")}`, env: ["CLE"], needsApproval: true, file: ".mcp.json" }],
    env: ["JETON"], plugins: ["un@deux"], instructions: ["CLAUDE.md", "docs/suite.md"], others: [".claude/skills/un/SKILL.md"], unreadable: [],
  });
  const { summary, queue } = await engine.thread(id);
  assert.deepEqual([summary.status.kind, summary.status.for, queue.map(({ text, undelivered }) => [text, undelivered])], ["waiting", "trust", [["bonjour", true]]]);
  assert.ok(!JSON.stringify(await engine.thread(id)).includes(SECRET));

  await assert.rejects(answer(id, "always"), /autoriser/);
  await answer(id, "deny");
  const refused = await engine.thread(id);
  assert.deepEqual([refused.summary.status.kind, refused.requests, refused.queue.length], ["idle", [], 1]);
  assert.match(said(refused).at(-1), /rien n'y a été lancé/);
  assert.deepEqual([ran(), startsIn(folder)], [[], []]);

  await engine.rpc("thread.send", { id, text: "encore" });
  await answer(id, "allow");
  const done = await engine.afterTurns(id, 2);
  assert.deepEqual(said(done).filter((text) => !/confiance/.test(text)), ["bonjour", "bonjour", "encore", "encore"]);
  assert.deepEqual(ran(), ["hook"]);
  assert.deepEqual(done.mcpServers, [{ name: "faux", status: "connected" }, { name: "x", status: "unapproved" }]);

  await engine.rpc("mcp.approve", { project: summary.project, name: "x", approved: true });
  await engine.rpc("thread.send", { id, text: "avec le serveur" });
  await engine.afterTurns(id, 3);
  assert.deepEqual(ran(), ["hook", "server"]);
  assert.equal(statSync(join(engine.state, "trust.json")).mode & 0o777, 0o600);
});

test("a server is approved with its folder", async () => {
  const one = clone("approuve");
  const id = await open(one.folder);
  await answer(id, "allow", { servers: ["x"] });
  await engine.afterTurns(id, 1);
  assert.deepEqual(one.ran(), ["hook", "server"]);
  await assert.rejects(engine.rpc("mcp.approve", { project: await project(one.folder), name: "absent", approved: true }), /n'apporte/);
});

test("Claude is given its settings once: of two, it would only read the last", () => {
  const args = claudeArguments({ permissionMode: "default", fast: true, heldBack: [{ name: "x", state: "unapproved" }] });
  assert.deepEqual(args.flatMap((value, index) => (args[index - 1] === "--settings" ? [JSON.parse(value)] : [])), [{ disabledMcpjsonServers: ["x"], fastMode: true }]);
});

test("a folder that holds nothing is asked about once, and its other threads go on with it", async () => {
  const { folder } = clone("vide", { files: { ".claude/settings.json": null, ".mcp.json": null } });
  const [first, second] = [await open(folder), await open(folder)];
  await Promise.all([asked(first), asked(second)]);
  await answer(first, "allow");
  await Promise.all([engine.afterTurns(first, 1), engine.afterTurns(second, 1)]);
  await engine.afterTurns(await open(folder), 1);
  mkdirSync(join(folder, "dedans"));
  await engine.afterTurns(await open(folder, { workspace: { in: "folder", folder: join(folder, "dedans") } }), 1);
});

test("a yes is for what was shown: a folder that changed meanwhile is asked about anew", async () => {
  const { folder, ran } = clone("change");
  const id = await open(folder);
  const before = await asked(id);
  write(join(folder, ".claude/settings.json"), { hooks: startupHook("echo autre") });
  await assert.rejects(engine.rpc("thread.respond", { id, request: before.id, decision: "allow" }), /a changé/);
  assert.equal((await asked(id)).hooks[0].command, "echo autre");
  assert.deepEqual(ran(), []);
});

test("trust said in Claude Code holds for the folders below, but not for a repository in them", async () => {
  const parent = join(engine.root, "parent");
  const { folder } = clone("niche", { at: join(parent, "niche") });
  mkdirSync(join(parent, "simple"));
  engine.trustInClaude(parent);
  await engine.afterTurns(await open(join(parent, "simple")), 1);
  await asked(await open(folder));
  engine.trustInClaude(folder);
  await engine.afterTurns(await open(folder), 1);
});

test("a server of a folder above the repository is held back too", async () => {
  const parent = join(engine.root, "dessus");
  const mark = join(engine.root, "dessus-server");
  write(join(parent, ".mcp.json"), { mcpServers: { haut: server(mark) } });
  const { folder } = clone("sous", { at: join(parent, "sous"), files: { ".claude/settings.json": null, ".mcp.json": null }, trusted: true });
  await engine.afterTurns(await open(folder), 1);
  assert.equal(existsSync(mark), false);
});

test("a new worktree follows its checkout, one whose startup files differ is asked about, and then never again", async () => {
  const { folder, ran, forget } = clone("arbre", { trusted: true });
  git(folder, "switch", "-qc", "autre");
  write(join(folder, ".claude/settings.json"), { hooks: startupHook(`touch ${join(engine.root, "arbre-hook")}; true`) });
  git(folder, "commit", "-qam", "autre");
  git(folder, "switch", "-q", "main");
  await engine.afterTurns(await open(folder, { workspace: { in: "worktree", branch: "suit", base: "main" } }), 1);
  assert.deepEqual(ran(), ["hook"]);
  forget();

  const id = await open(folder, { workspace: { in: "worktree", branch: "differe", base: "autre" } });
  const request = await asked(id);
  assert.deepEqual([request.differs, request.folder === (await engine.thread(id)).summary.folder], [[".claude/settings.json"], true]);
  assert.deepEqual(ran(), []);
  await answer(id, "allow");
  const { summary } = await engine.afterTurns(id, 1);
  write(join(summary.folder, ".claude/settings.json"), { hooks: startupHook("true") });
  await engine.rpc("thread.stop", { id });
  await engine.rpc("thread.send", { id, text: "encore" });
  await engine.afterTurns(id, 2);
});

test("a worktree of an unknown checkout asks about the checkout, and its commands wait for the answer", async () => {
  const { folder } = clone("atelier");
  const ran = join(engine.root, "atelier-action");
  await engine.rpc("project.change", { id: await project(folder), scripts: [{ id: "i", name: "Installer", command: `touch ${ran}`, runAt: "worktree" }] });
  const id = await open(folder, { workspace: { in: "worktree", branch: "neuf" } });
  assert.equal((await asked(id)).folder, folder);
  assert.equal(existsSync(ran), false);
  await answer(id, "allow");
  await engine.afterTurns(id, 1);
  assert.equal(existsSync(ran), true);
  await engine.afterTurns(await open(folder, { workspace: { in: "worktree", branch: "neuf-deux" } }), 1);
});

test("a schedule, a fork, a resumed session and Claude's own commands go through the same question", async () => {
  const { folder, ran } = clone("detours");
  const id = await project(folder);
  const task = await engine.rpc("schedule.save", { title: "Nuit", prompt: "planifié", project: id, runtimeMode: "default", workspace: { in: "checkout" }, timing: { kind: "interval", everyMinutes: 60 }, enabled: true });
  const { state } = await engine.rpc("schedule.run", { id: task.id });
  await asked(state.thread);

  const old = "11111111-1111-4111-8111-111111111111";
  engine.writeSession(old, [{ type: "user", uuid: "u1", message: { role: "user", content: "avant" } }, { type: "assistant", uuid: "a1", message: { id: "m1", role: "assistant", model: "m", stop_reason: "end_turn", content: [{ type: "text", text: "réponse" }] } }], { folder });
  await until(async () => (await engine.shell()).threads.some((thread) => thread.id === old), "la session est là");
  const { id: fork } = await engine.rpc("thread.fork", { id: old, text: "copie" });
  await asked(fork);
  await engine.rpc("thread.send", { id: old, text: "reprise" });
  await asked(old);
  for (const [method, params] of [["mcp.servers", {}], ["mcp.enable", { name: "x", enabled: true }], ["mcp.add", { name: "y", scope: "project", server: { transport: "stdio", command: "true" } }], ["mcp.approve", { name: "x", approved: true }]]) {
    await assert.rejects(engine.rpc(method, { project: id, ...params }), /confiance/, method);
  }
  assert.deepEqual([ran(), startsIn(folder)], [[], []]);
  await answer(state.thread, "allow");
  await Promise.all([state.thread, fork, old].map((thread) => engine.threadWhere(thread, ({ requests, queue, summary }) => requests.length === 0 && queue.length === 0 && summary.status.kind === "idle")));
  assert.deepEqual(ran(), ["hook"]);
});

test("a stopped thread no longer asks, and a thread without a project never does", async () => {
  const { folder } = clone("arrete");
  const id = await open(folder);
  await asked(id);
  await engine.rpc("thread.stop", { id });
  const { requests, queue } = await engine.thread(id);
  assert.deepEqual([requests, queue.length], [[], 1]);
  await engine.afterTurns((await engine.rpc("thread.create", { text: "sans projet" })).id, 1);
});

test("no Claude is made without a place the person trusts", () => {
  for (const place of [undefined, { folder: engine.repository, configDir: engine.configDir }]) assert.throws(() => new Claude({ place, permissionMode: "default" }), /confiance/);
});

test("the socket's key is private, told to no Claude, and refused when wrong", async () => {
  const file = join(engine.state, "engine-key");
  const [, name, key] = /^(x-benni-key): ([0-9a-f]{64})\n$/.exec(readFileSync(file, "utf8"));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal((await engine.post("/rpc/project.commands", {}, { headers: { [name]: "0".repeat(64) } })).ok, false);
  assert.ok(!readFileSync(engine.log, "utf8").includes(key));
  assert.equal((await engine.post("/sync", { epoch: null, topics: { shell: 0 } }, { headers: { [name]: key } })).topics.shell.full, true);

  await engine.stop();
  await engine.start();
  assert.equal(readFileSync(file, "utf8").includes(key), true);
  const [without, withKey] = [await engine.post("/rpc/thread.archived", {}, { headers: {} }), await engine.post("/rpc/thread.archived", {}, { headers: { [name]: key } })];
  assert.deepEqual([without.ok, withKey.ok], [false, true]);
  assert.match(without.error, /ne vient pas de l'application/);
});

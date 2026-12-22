// The second part of the real thing (see views-live.test.js): several models at once, work left behind a turn, a side
// question, a cleared context, a thread without a project. A real engine of its own and a real Claude, haiku only.
//   BENNI_LIVE=1 node --test test/benni-code/views-live-more.test.js

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { click, context, eventually, find, host, textOf } from "./views-host.js";

const LIVE = { skip: process.env.BENNI_LIVE !== "1", timeout: 120000 };
const SERVER = fileURLToPath(new URL("../../mods/benni-code/engine/server.js", import.meta.url));
const CLAUDE_MS = 80000;
const HAIKUS = ["haiku", "claude-haiku-4-5-20251001"];

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { goTo, openThread, shownThread } = await import("../../mods/benni-code/client-navigation.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SidebarScreen } = await import("../../mods/benni-code/views/sidebar.js");
const { isSideChat } = await import("../../mods/benni-code/views/sidebar-choices.js");
const { runningWork } = await import("../../mods/benni-code/views/chat-background.js");

let root, repository, engine, chat, sidebar;
const slug = (path) => path.replace(/[^a-zA-Z0-9]/g, "-");
function mount(Screen) {
  const screen = new Screen(new EngineClient({ engine: `${root}/s` }, {}));
  host.listeners.set(screen, () => screen.moved?.(context()));
  host.commands.set(screen, (name) => (name === "changed" ? screen.sharedChanged?.(context()) : screen.command?.(name, context())));
  screen.init(context());
  return screen;
}
const drawn = (screen) => screen.render(context());
/** Those of this trial: the engine also lists the person's own sessions, which are only read. */
const threads = () => sidebar.engine.shell.threads.filter(({ folder }) => folder.startsWith(root));
const say = (text) => { chat.composer.field.type(text); chat.composer.trigger = null; chat.composer.field.enter(); };
const comes = (check, what) => eventually(check, `${what} (${JSON.stringify(host.notified.at(-1))})`, CLAUDE_MS);
const isIdle = (id) => threads().find((thread) => thread.id === id)?.status.kind === "idle";
const answers = () => chat.detail.items.filter((item) => item.kind === "assistant").map((item) => item.markdown);

before(async () => {
  if (LIVE.skip) return;
  root = realpathSync(mkdtempSync("/tmp/bm-"));
  repository = `${root}/depot-essai`;
  mkdirSync(repository);
  writeFileSync(`${repository}/lisez-moi.md`, "# Essai\n");
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.email", "essai@exemple.fr"], ["config", "user.name", "Essai"], ["add", "."], ["commit", "-qm", "premier"]]) execFileSync("git", args, { cwd: repository });
  engine = spawn(process.execPath, [SERVER], { env: { ...process.env, BENNI_ENGINE_HOME: `${root}/s` }, stdio: "ignore" });
  await eventually(() => existsSync(`${root}/s/engine.sock`), "the engine");
  sidebar = mount(SidebarScreen);
  chat = mount(ChatScreen);
  chat.size = { width: 1400, height: 900 };
  await comes(() => sidebar.engine.shell?.models.length > 0, "the models");
  await chat.engine.rpc("settings.change", { worktreesFolder: `${root}/worktrees` });
  const project = await chat.engine.rpc("project.add", { folder: repository });
  goTo({ kind: "new", project: project.id });
  await comes(() => chat.fresh.project?.id === project.id && chat.fresh.branches.length > 0, "the project");
  chat.choose({ model: HAIKUS[0], effort: "low", runtimeMode: "bypassPermissions" }, context());
});
after(async () => {
  if (LIVE.skip) return;
  chat.engine.stop();
  sidebar.engine.stop();
  const left = new Promise((resolve) => engine.once("exit", resolve));
  engine.kill();
  await left;
  // Claude names a transcripts folder after the folder it ran in: those of this trial all begin with its own.
  for (const { configDir } of chat.engine.shell.accounts) {
    if (!existsSync(`${configDir}/projects`)) continue;
    for (const name of readdirSync(`${configDir}/projects`)) if (name.startsWith(`${slug(root)}-`)) rmSync(`${configDir}/projects/${name}`, { recursive: true, force: true });
  }
  rmSync(root, { recursive: true, force: true });
  setTimeout(() => process.exit(), 50).unref();
});

test("one message goes to two models, each in a worktree of its own, in one group", LIVE, async () => {
  chat.fresh.compare(HAIKUS[1], context());
  say("Réponds seulement : cerise");
  const press = async (id) => click(await comes(() => find(drawn(chat), id), id));
  await press("trust-no");
  await comes(() => textOf(drawn(chat)).join("\n").includes("Claude n'a pas été lancé dans ce dossier."), "what a refusal does");
  assert.ok(!threads().some(({ status }) => ["starting", "working"].includes(status.kind)), "nothing runs");
  await press("ask-trust-again");
  await press("trust-yes");
  await comes(() => threads().length === 2 && threads().every(({ group }) => group), "two threads in a group");
  await comes(() => threads().every(({ worktree, id }) => worktree && isIdle(id)), "both answers, each in a worktree");
  assert.equal(new Set(threads().map(({ folder }) => folder)).size, 2);
  assert.equal(new Set(threads().map(({ group }) => group)).size, 1);
});

test("a shell left running shows its output and is stopped from the conversation", LIVE, async () => {
  await comes(() => chat.detail, "the conversation");
  say("Avec Bash et run_in_background à true, lance exactement : echo depart; sleep 300. Puis réponds seulement : lancé");
  const [work] = await comes(() => (chat.detail && runningWork(chat.detail).length > 0 ? runningWork(chat.detail) : null), "the shell");
  await comes(() => isIdle(shownThread()), "the end of the turn");
  click(find(drawn(chat), `background-line-${work.id}`));
  await comes(() => textOf(drawn(chat)).join("\n").includes("depart"), "its output");
  click(find(drawn(chat), `background-stop-${work.id}`));
  await comes(() => runningWork(chat.detail).length === 0, "it to stop");
});

test("« /btw » asks a copy, out of the list, with the same context", LIVE, async () => {
  const parent = shownThread();
  const known = new Set(threads().map(({ id }) => id));
  say("/btw Quel fruit t'ai-je demandé de répondre au tout début ? Un seul mot.");
  const side = await comes(() => threads().find(({ id }) => !known.has(id)), "the copy");
  assert.equal(side.parent, parent);
  await comes(() => isSideChat(side.id), "the note");
  openThread(side.id);
  await comes(() => chat.detail?.summary.id === side.id && isIdle(side.id) && /cerise/i.test(answers().at(-1) ?? ""), "its answer");
  assert.ok(!sidebar.groups.some((group) => group.threads.some(({ id }) => id === side.id)), "the list leaves it out");
  openThread(parent);
  await comes(() => chat.detail?.summary.id === parent, "the parent");
});

test("a cleared context forgets, and the conversation stays on screen", LIVE, async () => {
  const items = chat.detail.items.length;
  chat.ownCommands().find(({ name }) => name === "clear").run(context());
  await comes(() => chat.detail.items.length > items, "the mark in the conversation");
  say("Quel fruit t'ai-je demandé plus haut ? Si tu ne sais pas, réponds seulement : inconnu");
  await comes(() => isIdle(shownThread()) && /inconnu/i.test(answers().at(-1) ?? ""), "that it does not know");
  assert.ok(answers().some((answer) => /cerise/i.test(answer)), "what was said before is still there");
});

test("a thread without a project gets a folder of its own, which can become a project", LIVE, async () => {
  goTo({ kind: "new", project: null, free: true });
  await comes(() => chat.fresh.isFree, "the new thread");
  say("Réponds seulement : prune");
  await comes(() => chat.detail?.summary.folder.startsWith(root) && isIdle(shownThread()) && /prune/i.test(answers().at(-1) ?? ""), "its answer");
  const before = chat.detail.summary.project;
  assert.equal(chat.engine.shell.projects.find(({ id }) => id === before).scratch, true);
  await chat.engine.rpc("project.add", { folder: chat.detail.summary.folder });
  await comes(() => chat.detail.summary.project !== before, "a project of its own");
  assert.deepEqual(host.failures, []);
});

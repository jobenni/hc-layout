// The real thing, end to end: the screens' own code, a real engine on a state folder of its own, a real Claude (haiku)
// in a throwaway repository. It costs a few cents, so it only runs when asked:
//   BENNI_LIVE=1 node --test test/benni-code/views-live.test.js

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { click, context, eventually, find, host, textOf } from "./views-host.js";

const LIVE = { skip: process.env.BENNI_LIVE !== "1", timeout: 120000 };
const SERVER = fileURLToPath(new URL("../../mods/benni-code/engine/server.js", import.meta.url));
const CLAUDE_MS = 90000;

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { openThread, shownThread } = await import("../../mods/benni-code/client-navigation.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SidebarScreen } = await import("../../mods/benni-code/views/sidebar.js");

let root, repository, engine, chat, sidebar;

function mount(Screen) {
  const screen = new Screen(new EngineClient({ engine: `${root}/s` }, {}));
  host.listeners.set(screen, () => screen.moved?.(context()));
  host.commands.set(screen, (name) => (name === "changed" ? screen.sharedChanged?.(context()) : screen.command?.(name, context())));
  screen.init(context());
  return screen;
}
const drawn = (screen) => screen.render(context());
const shows = (screen, text) => eventually(() => textOf(drawn(screen)).join("\n").includes(text), `« ${text} » (${screen.engine.problem ?? ""} ${JSON.stringify(host.notified)})`, CLAUDE_MS);
const press = async (id) => click(await eventually(() => find(drawn(chat), id), id, CLAUDE_MS));
const status = () => chat.detail?.summary.status.kind;
const reaches = (kind) => eventually(() => status() === kind, `status ${kind}, still ${status()}`, CLAUDE_MS);
const say = (text) => { chat.composer.field.type(text); chat.composer.field.enter(); };
const answers = () => chat.detail.items.filter((item) => item.kind === "assistant").map((item) => item.markdown);

before(async () => {
  if (LIVE.skip) return;
  root = realpathSync(mkdtempSync("/tmp/bl-"));
  repository = `${root}/depot-essai`;
  mkdirSync(repository);
  writeFileSync(`${repository}/lisez-moi.md`, "# Essai\n");
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.email", "essai@exemple.fr"], ["config", "user.name", "Essai"], ["add", "."], ["commit", "-qm", "premier"]]) execFileSync("git", args, { cwd: repository });
  engine = spawn(process.execPath, [SERVER], { env: { ...process.env, BENNI_ENGINE_HOME: `${root}/s` }, stdio: "ignore" });
  await eventually(() => existsSync(`${root}/s/engine.sock`), "the engine");
  sidebar = mount(SidebarScreen);
  chat = mount(ChatScreen);
  chat.size = { width: 1400, height: 900 };
});
after(async () => {
  if (LIVE.skip) return;
  chat.engine.stop();
  sidebar.engine.stop();
  const { project } = chat.detail.summary;
  const { configDir } = chat.engine.shell.projects.find(({ id }) => id === project);
  const left = new Promise((resolve) => engine.once("exit", resolve));
  engine.kill();
  await left;
  rmSync(root, { recursive: true, force: true });
  // Claude names a project's transcripts after its folder: this one only ever held this trial.
  rmSync(`${configDir}/projects/${repository.replace(/[^a-zA-Z0-9]/g, "-")}`, { recursive: true, force: true });
  setTimeout(() => process.exit(), 50).unref();
});

test("adding the folder, choosing haiku and typing creates a thread; an authorization is given", LIVE, async () => {
  await eventually(() => sidebar.engine.shell, "the shell", CLAUDE_MS);
  host.pickedFolder = repository;
  sidebar.addProject(context());
  await shows(chat, "depot-essai");
  await eventually(() => sidebar.engine.shell.models.length > 0, "the models", CLAUDE_MS);
  chat.choose({ model: "haiku", effort: "low", runtimeMode: "default" }, context());
  say("Lance exactement cette commande avec Bash, sans rien d'autre : echo bonjour > essai.txt");
  await press("trust-yes");
  await press("allow");
  await reaches("idle");
  assert.equal(readFileSync(`${repository}/essai.txt`, "utf8").trim(), "bonjour");
  await shows(sidebar, chat.detail.summary.title);
});

test("a question is answered from its panel", LIVE, async () => {
  say("Avec l'outil AskUserQuestion, pose-moi une seule question à choix unique : bleu ou rouge ? Ensuite réponds seulement par la couleur choisie.");
  await eventually(() => chat.detail.requests[0]?.kind === "question", "the question", CLAUDE_MS);
  const wanted = chat.detail.requests[0].questions[0].options.findIndex((option) => /rouge/i.test(option.label));
  await press(`option-0-${wanted}`);
  await reaches("idle");
  assert.match(answers().at(-1), /rouge/i);
});

test("a message sent during a turn waits, is edited in place, and the button stops the turn", LIVE, async () => {
  say("Écris un poème de 80 vers sur la mer, sans outil.");
  await reaches("working");
  say("Réponds seulement : pomme");
  await eventually(() => chat.detail.queue.length === 1, "the queue", CLAUDE_MS);
  await press(`edit-${chat.detail.queue[0].id}`);
  chat.queue.editing.field.set_value("Réponds seulement : poire");
  await press("queue-save");
  await eventually(() => /poire/.test(chat.detail.queue[0]?.text), "the edited message", CLAUDE_MS);
  await press("send");
  await reaches("idle");
  assert.equal(chat.detail.queue.length, 1, "an interrupted turn keeps its queue");
  await press(`steer-${chat.detail.queue[0].id}`);
  await eventually(() => chat.detail.queue.length === 0 && status() === "idle" && /poire/i.test(answers().at(-1) ?? ""), "the queued message's answer", CLAUDE_MS);
  assert.equal(shownThread(), chat.detail.summary.id);
  assert.deepEqual(host.failures, []);
});

test("a sub-agent's authorization is asked, and given, in the parent's conversation", LIVE, async () => {
  say("Avec l'outil Agent, lance un seul sous-agent general-purpose, au premier plan, chargé d'exécuter exactement cette commande Bash : echo enfant > enfant.txt");
  const asked = await eventually(() => chat.detail.requests.find((request) => request.subagent !== null), "a request from a sub-agent", CLAUDE_MS);
  assert.ok(chat.detail.subagents.some(({ id }) => id === asked.subagent), "the sub-agent is one of the thread's");
  await shows(chat, "Sous-agent : ");
  await press("allow");
  await reaches("idle");
  assert.equal(readFileSync(`${repository}/enfant.txt`, "utf8").trim(), "enfant");
});

test("the conversation goes on from an earlier answer in a copy, and back to before a message", LIVE, async () => {
  const parent = shownThread();
  const items = chat.detail.items.length;
  const fork = chat.listed.find((row) => row.item?.kind === "turnEnd" && row.answer);
  chat.actions.forkAt(fork.answer, context());
  await eventually(() => shownThread() !== parent && chat.detail, "the copy", CLAUDE_MS);
  assert.ok(chat.detail.items.length < items, "the copy stops at that answer");
  assert.equal(chat.detail.summary.parent, parent);
  openThread(parent);
  const last = await eventually(() => chat.detail?.summary.id === parent && chat.detail.items.findLast((item) => item.kind === "user"), "the parent", CLAUDE_MS);
  chat.actions.rewind(last, false, context());
  await eventually(() => chat.composer.current === last.text, "the message in the composer", CLAUDE_MS);
  chat.composer.takeMessage();
  say("Quel mot t'ai-je demandé de répondre juste avant ? Réponds par ce seul mot.");
  await reaches("working");
  await reaches("idle");
  assert.match(answers().at(-1), /poire/i);
});

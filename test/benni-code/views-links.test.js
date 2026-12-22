import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { click, context, eventually, find, findByText, host, shortFolder, textOf } from "./views-host.js";
import { fakeEngine } from "./fake-engine.js";

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { goTo, openThread } = await import("../../mods/benni-code/client-navigation.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SubagentsScreen } = await import("../../mods/benni-code/views/subagents.js");
const { openSubagent } = await import("../../mods/benni-code/views/subagents-open.js");
const { ThreadMenu } = await import("../../mods/benni-code/views/sidebar-menu.js");
const { tokens } = await import("../../mods/benni-code/ui/tokens.js");

const folder = shortFolder("links");
let engine;
before(async () => { engine = await fakeEngine(folder); });
after(async () => { engine.close(); await rm(folder, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });
const mounted = [];
afterEach(() => { for (const screen of mounted.splice(0)) { screen.engine.stop(); host.listeners.delete(screen); host.commands.delete(screen); } });

function mount(Screen) {
  const screen = new Screen(new EngineClient({ engine: folder }, {}));
  mounted.push(screen);
  host.listeners.set(screen, () => screen.moved?.(context()));
  host.commands.set(screen, (name) => screen.command?.(name, context()));
  screen.init(context());
  screen.size = { width: 1400, height: 900 };
  return screen;
}
const drawn = (screen) => screen.render(context());
const shows = (screen, text) => eventually(() => textOf(drawn(screen)).join("\n").includes(text), `« ${text} » (${JSON.stringify(host.notified)})`);
const requests = (screen) => { const asked = []; const { rpc } = screen.engine; screen.engine.rpc = function (method, params) { asked.push([method, params]); return rpc.call(this, method, params); }; return asked; };

test("news of a watched pull request says why it is held, is sent or dropped, and cannot be edited", async () => {
  openThread("t-done");
  const chat = mount(ChatScreen);
  await shows(chat, "en attente de ton accord");
  await shows(chat, "Ce thread travaille sans demander d'autorisation");
  assert.equal(find(drawn(chat), "edit-news-1"), null);
  const asked = requests(chat);
  click(find(drawn(chat), "news-news-1-send"));
  await eventually(() => asked.some(([method, { message }]) => method === "thread.queue.steer" && message === "news-1"), "the news to go");
});

test("a pull request is linked by its number and unlinked from the card", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  await shows(chat, "Fuseau du cabinet dans les réglages");
  const menu = new ThreadMenu({ engine: chat.engine, threads: [chat.detail.summary], close: () => {} });
  click(findByText(menu.render("m", tokens()), "Lier"));
  click(findByText(menu.render("m", tokens()), "Une pull request…"));
  menu.field.type("#130");
  menu.submitForm(context());
  await shows(chat, "Pull request 130");
  click(find(drawn(chat), "unlink-pull-130"));
  await eventually(() => !textOf(drawn(chat)).includes("Pull request 130"), "it to go");
});

test("a sub-agent opens from the card on its own conversation", async () => {
  openThread("t-work");
  const panel = mount(SubagentsScreen);
  await shows(panel, "Lister les tests de fuseau");
  openSubagent("a1");
  await shows(panel, "Cherche tous les usages de DUREE_JOURNEE");
  await shows(panel, "Je lis le second.");
  click(find(drawn(panel), "subagent-back"));
  await shows(panel, "Lister les tests de fuseau");
});

test("Claude drafts a commit and a pull request that the person can change before anything leaves", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  await shows(chat, "Les patients voient");
  const asked = requests(chat);
  chat.openDialog("commit", context());
  await eventually(() => chat.dialog.status, "the status");
  click(find(drawn(chat), "git-dialog-propose"));
  await eventually(() => chat.dialog.message.value().startsWith("Lire l'heure de fermeture"), "the message");
  chat.dialog.close(context());
  chat.openDialog("pullRequest", context());
  await eventually(() => chat.dialog.status, "the status");
  chat.dialog.existing = null;
  chat.dialog.base.type("release/2");
  click(find(drawn(chat), "git-dialog-propose"));
  await eventually(() => chat.dialog.title.value().startsWith("Créneaux justes"), "the title");
  assert.match(chat.dialog.body.value(), /Vers release\/2/);
  assert.ok(!asked.some(([method]) => ["git.commit", "git.createPullRequest"].includes(method)));
  chat.dialog.create(context());
  await eventually(() => asked.some(([method, params]) => method === "git.createPullRequest" && params.base === "release/2"), "the pull request");
});

test("a new thread starts on a pull request's branch", async () => {
  goTo({ kind: "new", project: "agenda", pull: { number: 128, title: "Lire l'heure" } });
  const chat = mount(ChatScreen);
  await shows(chat, "#128 Lire l'heure");
  const asked = requests(chat);
  chat.composer.field.type("Relis cette branche");
  chat.composer.field.enter();
  await eventually(() => asked.some(([method]) => method === "thread.create"), "the thread");
  assert.deepEqual(asked.find(([method]) => method === "thread.create")[1].workspace, { in: "pull-request", number: 128 });
  await eventually(() => chat.detail, "the thread to open");
});

test("a deleted thread says so, and a window without a project offers to add one", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  await chat.engine.rpc("thread.delete", { id: "t-idle" });
  await eventually(() => chat.engine.shell.threads.every(({ id }) => id !== "t-idle"), "the thread to go");
  chat.engine.refollow(context());
  chat.engine.state = { ...chat.engine.state, topics: { ...chat.engine.state.topics, "thread:t-idle": { rev: 1, value: chat.engine.thread("t-idle"), error: "Thread inconnu" } } };
  assert.ok(textOf(drawn(chat)).includes("Ce thread n'existe plus"));
  goTo({ kind: "new", project: null });
  await shows(chat, "On travaille sur quoi dans");
  chat.fresh.project = null;
  assert.ok(textOf(drawn(chat)).includes("Aucun projet pour l'instant"));
});

test("an approval shows everything the tool was given, and what « Toujours autoriser » grants", async () => {
  openThread("t-approval");
  const chat = mount(ChatScreen);
  await shows(chat, "Bash(npm audit:*)");
  const first = textOf(drawn(chat)).join("\n");
  assert.ok(first.includes("timeout") && !textOf(drawn(chat)).includes("command"), "the command shows once, its options too");
  click(find(drawn(chat), "request-next"));
  click(find(drawn(chat), "request-next"));
  const mail = textOf(drawn(chat)).join("\n");
  for (const part of ["compta@example.com", "Factures de novembre", "Voici les factures.", "quoi qu'il fasse, dans tous tes projets"]) assert.ok(mail.includes(part), part);
});

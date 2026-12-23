// The choices of the settings, each seen from the screen it changes.

import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { click, context, eventually, find, findByText, host, shortFolder, textOf } from "./views-host.js";
import { fakeEngine } from "./fake-engine.js";
import { fakeWorld } from "./fake-world.js";

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { openThread } = await import("../../mods/benni-code/client-navigation.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SidebarScreen } = await import("../../mods/benni-code/views/sidebar.js");
const { ConfirmScreen, doConfirmed } = await import("../../mods/benni-code/views/sidebar-confirm.js");
const { deleteThreads, markThreads } = await import("../../mods/benni-code/views/sidebar-actions.js");
const { sidebarGroups } = await import("../../mods/benni-code/views/sidebar-model.js");
const { withoutSkills } = await import("../../mods/benni-code/views/composer-model.js");
const { choosePreference } = await import("../../mods/benni-code/views/settings-preferences.js");
const { clock, followTimeFormat } = await import("../../mods/benni-code/ui/format.js");
const { button } = await import("../../mods/benni-code/ui/controls.js");

const folder = shortFolder("preferences");
let engine;
before(async () => { engine = await fakeEngine(folder); });
after(async () => { engine.close(); await rm(folder, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });

const mounted = [];
afterEach(() => { host.shared.clear(); for (const screen of mounted.splice(0)) { screen.engine?.stop(); host.listeners.delete(screen); host.commands.delete(screen); } });
function mount(Screen) {
  const screen = new Screen(new EngineClient({ engine: folder }, {}));
  mounted.push(screen);
  screen.init(context());
  return screen;
}
const drawn = (screen) => screen.render(context());
const says = (screen) => textOf(drawn(screen)).join("\n");
const shows = (screen, text) => eventually(() => says(screen).includes(text), `« ${text} »`);

/** Every widest size an element and what it holds were given. */
const widest = (shown) => (shown?.isElement ? [...shown.target.calls.filter(([name]) => name === "max_w").map(([, size]) => size), ...shown.target.children.flatMap(widest)] : []);

test("Enter goes to the line and Cmd+Enter sends, when that is the choice", async () => {
  choosePreference("sendKey", "newline");
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  const sent = [];
  chat.composer.host.send = (message) => sent.push(message.text);
  chat.composer.field.type("- lait");
  chat.composer.enter(context());
  assert.equal(chat.composer.current, "- lait\n- ", "a list goes on, as with Shift+Enter");
  assert.deepEqual(sent, []);
  chat.composer.submitOther(context());
  assert.deepEqual(sent, ["- lait\n-"]);
});

test("a message written during a turn joins it, and Cmd+Enter then waits for its end", async () => {
  choosePreference("whenBusy", "steer");
  openThread("t-work");
  const chat = mount(ChatScreen);
  await shows(chat, "Au travail depuis");
  const sent = [];
  chat.composer.host.send = ({ text, steer }) => sent.push([text, steer]);
  chat.composer.field.type("un");
  chat.composer.enter(context());
  chat.composer.field.type("deux");
  chat.composer.submitOther(context());
  assert.deepEqual(sent, [["un", true], ["deux", false]]);
});

test("archiving and unpinning ask first, and only a yes does it", async () => {
  choosePreference("confirmArchive", true);
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Récents");
  const thread = sidebar.engine.shell.threads.find(({ id }) => id === "t-snooze");
  const isArchived = () => Boolean(sidebar.engine.shell.threads.find(({ id }) => id === "t-snooze").archivedAt);
  markThreads(sidebar.engine, context(), [thread], { archived: true });
  assert.equal(host.overlays.at(-1).props.role, "confirm");
  const question = new ConfirmScreen(null, { overlay: "o" });
  question.init(context());
  assert.ok(says(question).includes("Archiver « Nettoyer les anciens rendez-vous » ?"));
  click(find(drawn(question), "confirm-no"));
  doConfirmed(sidebar.engine, context());
  assert.equal(isArchived(), false);
  markThreads(sidebar.engine, context(), [thread], { archived: true });
  click(find(drawn(question), "confirm-yes"));
  assert.equal(host.ran.at(-1)[0], "benni-code.confirmed");
  doConfirmed(sidebar.engine, context());
  await eventually(isArchived, "the archive");
});

test("several threads are all deleted even though the row that asked closes with its tasks", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Récents");
  const threads = sidebar.engine.shell.threads.filter(({ id }) => ["t-done", "t-snooze"].includes(id));
  assert.equal(threads.length, 2);
  deleteThreads(threads);
  assert.equal(host.ran.at(-1)[0], "benni-code.confirmed");
  doConfirmed(sidebar.engine, context());
  await eventually(() => !sidebar.engine.shell.threads.some(({ id }) => threads.some((thread) => thread.id === id)), "both deletions");
});

test("the list follows its choices: no group for those at work, projects by name, fewer pages", async () => {
  const now = Date.now();
  const { shell } = fakeWorld(now);
  assert.ok(!sidebarGroups(shell, { now, workingApart: false }).some(({ id }) => id === "working"));
  assert.deepEqual(sidebarGroups(shell, { now, grouping: "project", byName: true }).flatMap(({ project, title }) => (project ? [title] : [])), ["agenda", "facturation", "site-vitrine"]);
  const page = (id) => ({ id, type: "block" });
  host.layout = { id: "root", children: [page("usage"), page("issues"), page("settings")] };
  choosePreference("sidebarEntries", ["issues"]);
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Récents");
  assert.deepEqual(["usage", "issues", "settings"].map((id) => find(drawn(sidebar), `page-${id}`) !== null), [false, true, true]);
  host.layout = null;
});

test("the conversation follows its choices: width, place under the message, effort as bars, window title", async () => {
  openThread("t-idle");
  choosePreference("composerPlaceShown", true);
  choosePreference("effortLook", "symbol");
  choosePreference("titleShowsThread", false);
  host.title = null;
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  assert.ok(find(drawn(chat), "composer-place"));
  assert.ok(find(drawn(chat), "effort-bars"));
  assert.ok(!says(chat).includes("Élevé"));
  assert.equal(host.title, null);
  choosePreference("chatWidth", 920);
  const widths = widest(drawn(chat));
  assert.ok(widths.includes(920) && !widths.includes(736));
});

test("hours read on twelve when asked, and skills leave the slash menu", () => {
  const at = new Date(2026, 11, 22, 14, 5).toISOString();
  followTimeFormat(() => "12");
  assert.equal(clock(at, Date.parse(at)), "2:05 PM");
  followTimeFormat(() => "24");
  assert.equal(clock(at, Date.parse(at)), "14:05");
  assert.deepEqual(withoutSkills([{ name: "compact" }, { name: "core:fix" }]).map(({ name }) => name), ["compact"]);
  assert.ok(findByText(button("un", "Un", "outline", { card: "#000000", borderStrong: "#000000", foreground: "#000000", hover: "#000000" }, () => {}), "Un"));
});

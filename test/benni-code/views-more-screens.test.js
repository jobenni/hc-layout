import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { click, context, eventually, find, findByText, host, shortFolder, textOf } from "./views-host.js";
import { fakeEngine } from "./fake-engine.js";

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { carryThread, goTo, openThread, shownThread } = await import("../../mods/benni-code/client-navigation.js");
const { runCommand } = await import("../../mods/benni-code/client-commands.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SidebarScreen } = await import("../../mods/benni-code/views/sidebar.js");
const { PaletteScreen } = await import("../../mods/benni-code/views/palette.js");
const { draftOf } = await import("../../mods/benni-code/views/composer-drafts.js");
const { isSideChat } = await import("../../mods/benni-code/views/sidebar-choices.js");

const folder = shortFolder("more-screens");
let engine;
before(async () => { engine = await fakeEngine(folder); });
after(async () => { engine.close(); await rm(folder, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });

const mounted = [];
afterEach(() => { for (const screen of mounted.splice(0)) { screen.engine?.stop(); host.listeners.delete(screen); host.commands.delete(screen); } });
function mount(Screen, props = {}) {
  const screen = new Screen(new EngineClient({ engine: folder }, {}), props);
  mounted.push(screen);
  const isOpen = () => mounted.includes(screen);
  host.listeners.set(screen, () => { if (isOpen()) screen.moved?.(context()); });
  host.commands.set(screen, (name) => isOpen() && (name === "changed" ? screen.sharedChanged?.(context()) : screen.command?.(name, context())));
  screen.init(context());
  return screen;
}
const drawn = (screen) => screen.render(context());
const says = (screen) => textOf(drawn(screen)).join("\n");
const shows = (screen, text) => eventually(() => says(screen).includes(text), `« ${text} » (${JSON.stringify(host.notified.at(-1))})`);
const press = (screen, id) => click(find(drawn(screen), id));
const key = (sidebar, name, modifiers = {}) => sidebar.keyPressed({ key: name, modifiers }, context());

test("the arrows walk the list, Enter opens, F2 renames in place and the menu answers to the keyboard", async () => {
  openThread("t-idle");
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Choisir le format des exports comptables");
  sidebar.command("focus-sidebar", context());
  assert.equal(sidebar.cursor, "t-idle", "it starts on the thread shown");
  key(sidebar, "home");
  const first = sidebar.cursor;
  key(sidebar, "down");
  assert.notEqual(sidebar.cursor, first);
  key(sidebar, "f2");
  const { field } = sidebar.onCursor;
  const renamed = sidebar.cursor;
  field.set_value("Un nouveau titre");
  field.handlers.submit({}, context());
  await eventually(() => sidebar.engine.shell.threads.find(({ id }) => id === renamed).title === "Un nouveau titre", "the new title");
  key(sidebar, "right");
  key(sidebar, "down");
  assert.ok(says(sidebar).includes("Mettre en veille"), "the menu is on the row");
  key(sidebar, "escape");
  assert.equal(sidebar.onCursor, null);
  key(sidebar, "home");
  key(sidebar, "enter");
  assert.equal(shownThread(), first);
});

test("holding the button of a row over the next ones settles them all, and one undo brings them back", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Ajouter la recherche par patient");
  const threads = sidebar.shownThreads();
  const [from, to] = [threads.findIndex(({ id }) => id === "t-done"), threads.findIndex(({ id }) => id === "t-side")];
  sidebar.sweepFrom(threads[from], { settled: true });
  sidebar.sweptOver(threads[to]);
  sidebar.drop(context());
  const settled = (id) => Boolean(sidebar.engine.shell.threads.find((one) => one.id === id).settledAt);
  await eventually(() => settled("t-done") && settled("t-side"), "both to be settled");
  await eventually(() => find(drawn(sidebar), "undo"), "the way back");
  press(sidebar, "undo");
  await eventually(() => !settled("t-done") && !settled("t-side"), "both to come back");
});

test("a group's name has a menu that acts on all its threads", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Recherche de patients");
  const heading = find(drawn(sidebar), "cluster-recent-g-recherche");
  heading.target.calls.find(([name, button]) => name === "on_mouse_down" && button === "right")[2]({ local_position: { x: 10, y: 10 } }, context());
  click(findByText(drawn(sidebar), "Épingler"));
  await eventually(() => sidebar.engine.shell.threads.filter(({ group }) => group === "g-recherche").every(({ pinnedAt }) => pinnedAt !== null), "the whole group pinned");
});

test("the same message goes to several models, each in its worktree, and the threads make a group", async () => {
  goTo({ kind: "new", project: "agenda" });
  const chat = mount(ChatScreen);
  await eventually(() => chat.fresh.branches.length > 0, "the branches");
  chat.fresh.compare("claude-haiku-5-5", context());
  assert.ok(says(chat).includes("2 modèles") && says(chat).includes("Un worktree par modèle"));
  const asked = [];
  const rpc = chat.engine.rpc.bind(chat.engine);
  chat.engine.rpc = (method, params) => { asked.push([method, params]); return rpc(method, params); };
  chat.composer.field.type("Répare l'export iCal");
  chat.composer.field.enter();
  await eventually(() => asked.some(([method]) => method === "group.create"), "the group");
  const made = asked.filter(([method]) => method === "thread.create").map(([, params]) => params);
  assert.deepEqual(made.map(({ model }) => model), ["claude-opus-5-6", "claude-haiku-5-5"]);
  assert.deepEqual(made.map(({ workspace }) => workspace.branch), ["repare-l-export-ical-opus-5-6", "repare-l-export-ical-haiku-5-5"]);
  assert.equal(asked.find(([method]) => method === "group.create")[1].threads.length, 2);
  await eventually(() => shownThread() !== null, "the first one to open");
});

test("a key pasted into the message is taken out before the draft is kept", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  chat.composer.field.type(`Utilise sk-ant-api03-${"Ab1_".repeat(8)} pour l'essai`);
  assert.equal(chat.composer.current, "Utilise [clé Anthropic retirée] pour l'essai");
  assert.equal(draftOf("t-idle").text, chat.composer.current);
  assert.ok(says(chat).includes("Une clé Anthropic était dans ce que tu as collé"));
  press(chat, "keys-understood");
  assert.ok(!says(chat).includes("Une clé Anthropic était"));
  chat.composer.takeMessage();
});

test("« /side » with a question asks a copy that stays out of the list", async () => {
  openThread("t-long");
  const chat = mount(ChatScreen);
  await shows(chat, "Écris le compte rendu complet.");
  const known = new Set(chat.engine.shell.threads.map(({ id }) => id));
  chat.composer.field.type("/side Combien de tables en tout ?");
  chat.composer.trigger = null;
  chat.composer.field.enter();
  const side = await eventually(() => chat.engine.shell.threads.find(({ id }) => !known.has(id)), "the copy");
  assert.equal(side.parent, "t-long");
  await eventually(() => isSideChat(side.id), "it to be noted as a side chat");
});

test("an answer's links to our pull requests show their title and state", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  await chat.engine.rpc("fake.stream", { id: "t-idle", text: "Voir https://github.com/exemple/agenda/pull/126. Et https://example.com/x", everyMs: 1 });
  await eventually(() => find(drawn(chat), "link-pull-126"), "the chip");
  assert.ok(textOf(find(drawn(chat), "link-pull-126")).includes("Recherche par patient"));
});

test("a thread dragged onto the conversation is cited with its transcript", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  carryThread(chat.engine.shell.threads.find(({ id }) => id === "t-settled"));
  chat.dropped({ local_position: { x: 40, y: 40 }, bounds: { width: 800, height: 600 } }, context());
  carryThread(null);
  assert.match(chat.composer.current, /le thread « Afficher les jours fériés » \(session Claude t-settled, transcription .*\/projects\/-Users-exemple-Code-agenda\/t-settled\.jsonl\)/);
  chat.composer.takeMessage();
});

test("a new thread's worktree and Claude's start show one after the other", async () => {
  goTo({ kind: "new", project: "agenda", workspace: "worktree" });
  const chat = mount(ChatScreen);
  await eventually(() => chat.fresh.branches.length > 0, "the branches");
  chat.composer.field.type("Prépare l'essai");
  chat.composer.field.enter();
  await eventually(() => shownThread() !== null, "the thread");
  await eventually(() => chat.detail, "its conversation");
  const summary = { ...chat.detail.summary, worktree: false, status: { kind: "starting", since: new Date().toISOString() } };
  const { preparing } = await import("../../mods/benni-code/views/chat-new.js");
  preparing.set(summary.id, "worktree");
  assert.deepEqual(textOf(chat.preparation(summary, { success: "#000000" })).slice(-2), ["Création du worktree", "Démarrage de Claude"]);
  assert.ok(textOf(chat.preparation({ ...summary, worktree: true, folder: "/w/essai" }, {})).includes("essai"));
  preparing.delete(summary.id);
});

test("F6 goes round the areas on screen, and Cmd+1 picks a model while its menu is open", async () => {
  openThread("t-idle");
  const node = (id, extra = {}) => ({ id, type: "block", ...extra });
  host.layout = { id: "root", children: [node("sidebar"), node("chat"), node("panel", { hidden: true })] };
  const chat = mount(ChatScreen);
  const sidebar = mount(SidebarScreen);
  await shows(chat, "Renomme les composants");
  const run = (name, screen = chat, role = "chat") => runCommand(name, { role, screen, engine: screen.engine }, context());
  chat.composer.field.handlers.focus({}, context());
  host.ran = [];
  run("next-area", sidebar, "sidebar");
  assert.equal(host.ran.at(-1)[0], "benni-code.focus-sidebar", "from the message, round to the list");
  run("next-area", sidebar, "sidebar");
  assert.equal(host.ran.at(-1)[0], "benni-code.focus-conversation");
  chat.composer.openMenu("model", context());
  drawn(chat);
  run("jump-2");
  await eventually(() => chat.detail.summary.model === "claude-sonnet-5-6", "the second model");
  assert.equal(shownThread(), "t-idle");
  chat.composer.closeMenus();
  host.layout = null;
});

test("the palette finds a setting, runs a script of the project and offers to clone an address", async () => {
  openThread("t-done");
  const palette = mount(PaletteScreen, { overlay: "o" });
  await eventually(() => palette.shell, "the shell");
  const type = (text) => { palette.field.set_value(""); palette.field.type(text); };
  type("clair ou sombre");
  assert.ok(says(palette).includes("Réglages"));
  type("lancer : tests");
  assert.ok(palette.entries().some(({ script }) => script?.id === "test"));
  palette.choose({ mode: "clone" }, context());
  type("pas une adresse");
  assert.equal(palette.entries().length, 0);
  type("git@github.com:exemple/agenda.git");
  assert.ok(says(palette).includes("Cloner « agenda » dans…"));
});

test("a pull request is merged from the card, once its question is answered", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  chat.size = { width: 1400, height: 900 };
  await shows(chat, "Lire l'heure de ferm");
  const asked = [];
  const rpc = chat.engine.rpc.bind(chat.engine);
  chat.engine.rpc = (method, params) => { if (method !== "forge.pull.act") return rpc(method, params); asked.push(params); return Promise.resolve(null); };
  press(chat, "pull-request");
  await eventually(() => find(drawn(chat), "merge-pull"), "the button");
  press(chat, "merge-pull");
  assert.equal(asked.length, 0, "it asks first");
  press(chat, "confirm-run");
  await eventually(() => asked.length === 1, "the merge");
  assert.deepEqual([asked[0].action, asked[0].method, asked[0].expectedHead, asked[0].project], ["merge", "squash", "abc", "agenda"]);
  await eventually(() => chat.dialog === null, "the dialog to close");
});

test("what runs behind the turns shows its output and stops, in the conversation and in the card", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  chat.size = { width: 1400, height: 900 };
  await shows(chat, "En ce moment en arrière-plan : 1");
  assert.ok(says(chat).includes("1 en cours sur 2"));
  press(chat, "background-line-w1");
  await shows(chat, "prêt sur le port 5173");
  press(chat, "background-stop-w1");
  await eventually(() => !says(chat).includes("En ce moment en arrière-plan"), "it to be gone from the conversation");
  assert.ok(says(chat).includes("0 en cours sur 2"));
});

test("the suggested message is taken with Tab, put away with Escape, and gone once something is written", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Lance les tests du formulaire");
  chat.composer.acceptSuggestion(context());
  assert.equal(chat.composer.current, "Lance les tests du formulaire et corrige ce qui casse.");
  assert.equal(find(drawn(chat), "suggestion"), null);
  chat.composer.takeMessage();
  assert.ok(find(drawn(chat), "suggestion"));
  chat.composer.escape(context());
  assert.equal(find(drawn(chat), "suggestion"), null);
});

test("a thread without a project is created with no project nor workspace", async () => {
  runCommand("new-thread-free", { role: "chat", screen: { command() {} }, engine: null }, context());
  goTo({ kind: "new", project: null, free: true });
  const chat = mount(ChatScreen);
  await shows(chat, "Sans projet : Claude travaille dans un dossier neuf.");
  let made = null;
  chat.engine.rpc = (method, params) => { if (method === "thread.create") made = params; return new Promise(() => {}); };
  chat.composer.field.type("Explique-moi les fuseaux horaires");
  chat.composer.field.enter();
  await eventually(() => made !== null, "the thread to be asked");
  assert.ok(!("project" in made) && !("workspace" in made));
});

test("a clone under way shows its step in the list and can be stopped", async () => {
  const sidebar = mount(SidebarScreen);
  await sidebar.engine.rpc("project.clone", { url: "https://example.com/outil.git", parent: "/tmp", name: "outil" });
  await shows(sidebar, "Téléchargement 42 %");
  const [{ id }] = sidebar.clones;
  press(sidebar, `clone-stop-${id}`);
  await eventually(() => !says(sidebar).includes("Téléchargement"), "the row to go");
});

test("an action the repository offers shows its whole command before it can be approved", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  chat.size = { width: 1400, height: 900 };
  await shows(chat, "Préparer le worktree");
  assert.ok(!says(chat).includes("npm ci &&"));
  press(chat, "offered-0");
  assert.ok(textOf(find(drawn(chat), "offered-review-0")).join("").includes("npm ci && cp ../.env.example .env"));
  press(chat, "offered-approve-0");
  await eventually(() => chat.engine.shell.projects.find(({ id }) => id === "agenda").scripts.some(({ name }) => name === "Préparer le worktree"), "the action among the project's own");
  await eventually(() => find(drawn(chat), "offered-0") === null, "the offer to go");
});

test("a new worktree takes only the repositories chosen", async () => {
  goTo({ kind: "new", project: "site", workspace: "worktree" });
  const chat = mount(ChatScreen);
  await shows(chat, "2 dépôts");
  chat.fresh.menu = "repositories";
  click(findByText(drawn(chat), "api"));
  assert.ok(says(chat).includes("1 dépôt sur 2"));
  let made = null;
  chat.engine.rpc = (method, params) => { if (method === "thread.create") made = params; return new Promise(() => {}); };
  chat.composer.field.type("Corrige le menu");
  chat.composer.field.enter();
  await eventually(() => made !== null, "the thread to be asked");
  assert.deepEqual(made.workspace.repositories, ["web"]);
});

test("a theme tried from the list goes back on Escape, only when another was tried and on the same layout", async () => {
  host.themes = [{ name: "nuit", light: false, colors: { background: "#111111" } }, { name: "encre", light: false, colors: { background: "#222222" } }];
  host.layout = { id: "root", children: [], theme: { dark: "nuit", light: "jour" } };
  const themesSet = () => host.ran.filter(([name]) => name === "app.theme").map(([, { name }]) => name);
  const list = (layout) => { host.shared.set("layout", layout); host.ran = []; const palette = mount(PaletteScreen, { mode: "themes", overlay: "o" }); return palette; };
  list("a").closed();
  assert.deepEqual(themesSet(), [], "nothing was tried");
  const tried = list("a");
  tried.move(1, context());
  tried.closed();
  assert.deepEqual(themesSet(), ["encre", "nuit"]);
  const left = list("a");
  left.move(1, context());
  host.shared.set("layout", "b");
  left.closed();
  assert.deepEqual(themesSet(), ["encre"], "another layout's theme is left alone");
  Object.assign(host, { themes: [], layout: null });
  host.shared.delete("layout");
});

test("a folder never trusted shows what it would run, and nothing starts without an answer", async () => {
  openThread("t-trust");
  const chat = mount(ChatScreen);
  await shows(chat, "Faire confiance à ce dossier");
  for (const expected of ["./scripts/prepare.sh --silencieux", "SessionStart · .claude/settings.json", "figma : npx figma-mcp", "Bash(npm run:*)", "CLAUDE.md"]) assert.ok(says(chat).includes(expected), expected);
  const answered = [];
  chat.engine.rpc = async (method, params) => { if (method === "thread.respond") answered.push(params); return null; };
  click(find(drawn(chat), "trust-Serveurs MCP éteints, sauf ceux que tu coches-0"));
  assert.deepEqual(answered, []);
  press(chat, "trust-yes");
  await eventually(() => answered.length === 1, "the answer");
  assert.deepEqual([answered[0].decision, answered[0].servers], ["allow", ["figma"]]);
});

test("once trust is refused, the thread says that nothing runs and offers the question again", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  const topic = chat.engine.state.topics["thread:t-idle"];
  topic.value = { ...topic.value, items: [...topic.value.items, { id: "refus", rev: 99, kind: "notice", tone: "info", text: "Pas de confiance pour ce dossier : rien n'y a été lancé, et ce que tu as écrit attend." }], queue: [{ id: "q9", text: "Va", attachments: [], undelivered: true }] };
  assert.ok(says(chat).includes("Claude n'a pas été lancé dans ce dossier. Ton message attend dans la file."));
  const asked = [];
  chat.engine.rpc = async (method, params) => { asked.push([method, params.message]); return null; };
  press(chat, "ask-trust-again");
  await eventually(() => asked.some(([method, message]) => method === "thread.queue.steer" && message === "q9"), "the question again");
});

test("a picture Claude would refuse or that is too large is attached as a copy it can take", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  const bitmap = (name, width, height) => {
    const row = Math.ceil((width * 3) / 4) * 4;
    const file = Buffer.alloc(54 + row * height, 200);
    file.write("BM", 0); file.writeUInt32LE(file.length, 2); file.writeUInt32LE(0, 6); file.writeUInt32LE(54, 10); file.writeUInt32LE(40, 14); file.writeInt32LE(width, 18); file.writeInt32LE(height, 22);
    file.writeUInt16LE(1, 26); file.writeUInt16LE(24, 28); file.fill(0, 30, 54);
    writeFileSync(`${folder}/${name}.bmp`, file);
    return `${folder}/${name}.bmp`;
  };
  const [large, small] = [bitmap("large", 3000, 20), bitmap("petite", 40, 20)];
  for (const [from, to] of [[large, "large.png"], [small, "petite.png"]]) execFileSync("sips", ["-s", "format", "png", from, "--out", `${folder}/${to}`], { stdio: "ignore" });
  chat.composer.attach([`${folder}/large.png`, `${folder}/petite.png`, small], context());
  await eventually(() => chat.composer.attachments[0] !== `${folder}/large.png` && chat.composer.attachments[2] !== small, "the copies");
  const [reduced, same, converted] = chat.composer.attachments;
  assert.equal(same, `${folder}/petite.png`, "a small one stays as it is");
  assert.match(converted, /\.jpeg$/);
  assert.match(execFileSync("sips", ["-g", "pixelWidth", reduced], { encoding: "utf8" }), /pixelWidth: 2576/);
  assert.match(execFileSync("sips", ["-g", "pixelWidth", converted], { encoding: "utf8" }), /pixelWidth: 40/);
  chat.composer.takeMessage();
});

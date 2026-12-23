import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { click, context, eventually, find, findByText, host, shortFolder, textOf } from "./views-host.js";
import { fakeEngine } from "./fake-engine.js";

const { EngineClient } = await import("../../mods/benni-code/client.js");
const { addToComposer, goTo, openThread, shownThread: currentThread } = await import("../../mods/benni-code/client-navigation.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { SidebarScreen } = await import("../../mods/benni-code/views/sidebar.js");
const { stashed } = await import("../../mods/benni-code/views/composer-drafts.js");
const { stoppedByHand } = await import("../../mods/benni-code/views/notifications.js");
const { regenerateTitle, undoLastAction, undoOffer } = await import("../../mods/benni-code/views/sidebar-actions.js");
const { doConfirmed } = await import("../../mods/benni-code/views/sidebar-confirm.js");
const { ThreadMenu } = await import("../../mods/benni-code/views/sidebar-menu.js");
const { tokens } = await import("../../mods/benni-code/ui/tokens.js");
const { PanelScreen } = await import("../../mods/benni-code/views/chat-panel.js");

const folder = shortFolder("screens");
let engine;
before(async () => { engine = await fakeEngine(folder); });
after(async () => { engine.close(); await rm(folder, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });

const mounted = [];
/** Stops the polls of the screens a test left, as Herdr does when a copy closes. */
afterEach(() => { for (const screen of mounted.splice(0)) { screen.engine?.stop(); host.listeners.delete(screen); host.commands.delete(screen); } });

function mount(Screen) {
  const screen = new Screen(new EngineClient({ engine: folder }, {}));
  mounted.push(screen);
  // A command on its way when a test ends must not wake its screen: in Herdr, a closed copy has no task left.
  const isOpen = () => mounted.includes(screen);
  host.listeners.set(screen, () => { if (isOpen()) screen.moved?.(context()); });
  host.commands.set(screen, (name) => isOpen() && (name === "changed" ? screen.sharedChanged?.(context()) : screen.command?.(name, context())));
  screen.init(context());
  return screen;
}
const shows = (screen, text) => eventually(() => textOf(screen.render(context())).join("\n").includes(text), `« ${text} » (${screen.engine.problem ?? ""} ${JSON.stringify(host.notified)})`);

test("the sidebar groups the threads and a click opens one", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Mettre à jour les dépendances de sécurité");
  const text = textOf(sidebar.render(context()));
  assert.deepEqual(["T'attendent", "Épinglés", "En cours", "Récents", "En veille", "Classés"].map((title) => text.includes(title)), Array(6).fill(true));
  assert.ok(!text.includes("Afficher les jours fériés"), "settled threads are folded at first");
  click(find(sidebar.render(context()), "thread-t-done"));
  await eventually(() => sidebar.engine.shell.threads.find((thread) => thread.id === "t-done").unread === false, "read");
});

test("a card names its project, except under that project's own heading", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Mettre à jour les dépendances de sécurité");
  const { shell } = sidebar.engine;
  const projectOf = (group) => shell.projects.find(({ id }) => id === group.threads[0].project).name;
  const cardOf = (group) => textOf(find(sidebar.render(context()), `thread-${group.threads[0].id}`));
  try {
    sidebar.command("group-by-state", context());
    const byState = sidebar.groups.find(({ card }) => card);
    assert.ok(cardOf(byState).includes(projectOf(byState)));
    sidebar.command("group-by-project", context());
    const folder = sidebar.groups.find(({ project }) => project !== undefined);
    assert.ok(!cardOf(folder).includes(projectOf(folder)));
    assert.ok(cardOf(folder).includes(folder.threads[0].title));
  } finally {
    sidebar.command("group-by-state", context());
  }
});

test("a conversation shows every kind of item, its queue and its details", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  chat.size = { width: 1400, height: 900 };
  await shows(chat, "Les patients voient un créneau");
  const text = textOf(chat.render(context())).join("\n");
  for (const expected of ["2 commandes, 2 modifications", "3 fichiers modifiés", "Conversation compactée", "Ensuite, mets à jour le CHANGELOG.", "Au travail depuis", "Limites d'usage", "Fenêtre de contexte", "84,2k / 200k", "Tâches"]) {
    assert.ok(text.includes(expected), expected);
  }
  await shows(chat, "localhost:5173");
});

for (const [id, expected] of [["t-approval", "Toujours autoriser"], ["t-question", "Quel format le comptable attend-il ?"], ["t-plan", "Le plan est prêt"], ["t-elsewhere", "Voir le terminal"], ["t-failed", "La limite de 5 heures est atteinte"]]) {
  test(`${id} shows « ${expected} »`, async () => {
    openThread(id);
    await shows(mount(ChatScreen), expected);
  });
}

test("Enter sends without its line break, Shift+Enter keeps it, and the answer streams in", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  const { field } = chat.composer;
  field.type("Première ligne");
  field.enter({ shift: true });
  field.type("Seconde ligne");
  field.enter();
  assert.equal(field.value(), "");
  await shows(chat, "Première ligne\nSeconde ligne");
  await shows(chat, "pour voir le défilement.");
});

test("a click in the sidebar opens the thread in the conversation, and coming back shows its rows again", async () => {
  openThread("t-plan");
  const chat = mount(ChatScreen);
  const sidebar = mount(SidebarScreen);
  await shows(chat, "Fais un plan");
  await shows(sidebar, "Importer les factures");
  click(find(sidebar.render(context()), "thread-t-failed"));
  await shows(chat, "Importe les factures de novembre.");
  openThread("t-plan");
  await shows(chat, "Fais un plan");
  openThread("t-plan");
  await shows(chat, "Fais un plan");
});

test("leaving a thread ends its long request at once", async () => {
  openThread("t-plan");
  const chat = mount(ChatScreen);
  await shows(chat, "Fais un plan");
  await eventually(() => chat.engine.pollMark, "a request in flight");
  const curlsOf = (mark) => execFileSync("sh", ["-c", `pgrep -f "$1" | wc -l`, "sh", mark], { encoding: "utf8" }).trim();
  const left = chat.engine.pollMark;
  openThread("t-failed");
  await shows(chat, "Importe les factures de novembre.");
  await eventually(() => curlsOf(left) <= 1, "the old request to end");
});

test("a message queued while Claude works can be taken back", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  await shows(chat, "Et ouvre la pull request");
  click(find(chat.render(context()), "drop-q2"));
  await eventually(() => !textOf(chat.render(context())).join("\n").includes("Et ouvre la pull request"), "the message to go");
});

test("answering a question sends every answer", async () => {
  openThread("t-question");
  const chat = mount(ChatScreen);
  await shows(chat, "Quel format");
  click(find(chat.render(context()), "option-0-2"));
  await shows(chat, "Quelles périodes exporter ?");
  click(find(chat.render(context()), "option-1-0"));
  click(find(chat.render(context()), "next"));
  await eventually(() => chat.detail.requests.length === 0, "the request to end");
});

test("a new thread starts in the chosen project and opens", async () => {
  goTo({ kind: "new", project: "facturation" });
  const chat = mount(ChatScreen);
  await shows(chat, "On travaille sur quoi dans");
  await shows(chat, "facturation");
  chat.composer.field.type("Ajoute la TVA à 5,5 %");
  chat.composer.field.enter();
  await shows(chat, "Ajoute la TVA à 5,5 %");
  assert.equal(chat.detail.summary.project, "facturation");
});

test("@ offers files and Enter takes the one highlighted", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  chat.composer.field.type("Regarde @ical");
  await eventually(() => chat.composer.suggestions.length > 0, "suggestions");
  chat.composer.field.enter();
  assert.equal(chat.composer.field.value(), "Regarde @src/export/ical.ts ");
});

const composerOf = (chat) => chat.composer;
const threadOf = (screen, id) => screen.engine.shell.threads.find((thread) => thread.id === id);

test("a queued message is changed in place", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  await shows(chat, "Ensuite, mets à jour le CHANGELOG.");
  click(find(chat.render(context()), "edit-q1"));
  chat.queue.editing.field.set_value("Ensuite, mets à jour le README.");
  click(find(chat.render(context()), "queue-save"));
  await shows(chat, "Ensuite, mets à jour le README.");
  assert.equal(chat.detail.queue[0].id, "q1");
});

test("a sub-agent's request names it, and the thread's other request is one press away", async () => {
  openThread("t-approval");
  const chat = mount(ChatScreen);
  await shows(chat, "Sous-agent : Corriger les failles signalées");
  await shows(chat, "1 sur 3 demandes");
  click(find(chat.render(context()), "request-next"));
  await shows(chat, "Modifier un fichier");
  click(find(chat.render(context()), "allow"));
  await eventually(() => chat.detail.requests.length === 2, "two requests left");
  assert.equal(chat.requests.request.subagent, "b1");
});

test("sending with « next » goes to the thread that has waited longest", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  await shows(chat, "Renomme les composants");
  composerOf(chat).field.type("Continue");
  composerOf(chat).submitOther(context());
  await eventually(() => threadOf(chat, currentThread())?.status.kind === "waiting", "a waiting thread");
  assert.notEqual(currentThread(), "t-idle");
  await eventually(() => composerOf(chat).draftKey === currentThread(), "the conversation to follow");
});

test("what is written stays with its thread, goes to the pile, and comes back", async () => {
  openThread("t-idle");
  const chat = mount(ChatScreen);
  const sidebar = mount(SidebarScreen);
  await shows(chat, "Renomme les composants");
  const composer = composerOf(chat);
  composer.field.type("À finir @src/export/ical.ts");
  openThread("t-failed");
  await shows(chat, "Importe les factures de novembre.");
  assert.equal(composer.current, "");
  await shows(sidebar, "Brouillon");
  openThread("t-idle");
  await eventually(() => composer.current === "À finir @src/export/ical.ts", "the draft");
  assert.equal(composer.field.tokens.at(-1).token.label, "ical.ts");
  composer.stash(context());
  assert.equal(composer.current, "");
  composer.unstash(stashed()[0], context());
  assert.equal(composer.current, "À finir @src/export/ical.ts");
  composer.takeMessage();
});

test("another view opens a new thread with its message written, and adds a passage to it", async () => {
  const chat = mount(ChatScreen);
  goTo({ kind: "new", project: "facturation", draft: "Corrige le check" });
  await eventually(() => composerOf(chat).current === "Corrige le check", "the draft");
  addToComposer("> const a = 1;");
  await eventually(() => composerOf(chat).current === "Corrige le check\n\n> const a = 1;\n\n", "the passage");
  composerOf(chat).takeMessage();
});

test("going back before a message returns it to the composer", async () => {
  openThread("t-work");
  const chat = mount(ChatScreen);
  await shows(chat, "Vérifie aussi l'export iCal");
  const before = chat.detail.items.length;
  const last = chat.detail.items.findLast((item) => item.kind === "user");
  chat.actions.rewind(last, false, context());
  await eventually(() => composerOf(chat).current === last.text, "the message");
  await eventually(() => chat.detail.items.length < before, "the end of the conversation to go");
  composerOf(chat).takeMessage();
});

test("settling can be undone from the sidebar, and several threads change together", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Renommer les composants");
  const isSettled = (id) => threadOf(sidebar, id).settledAt !== null;
  sidebar.open(threadOf(sidebar, "t-idle"), { modifiers: { platform: true } }, context());
  sidebar.open(threadOf(sidebar, "t-done"), { modifiers: { platform: true } }, context());
  await shows(sidebar, "2 sélectionnés");
  click(find(sidebar.render(context()), "selection-settle"));
  await eventually(() => isSettled("t-idle") && isSettled("t-done"), "both settled");
  await shows(sidebar, "2 classés");
  click(find(sidebar.render(context()), "undo"));
  await eventually(() => !isSettled("t-idle") && !isSettled("t-done"), "both back");
});

test("a thread dragged onto the pinned ones is pinned", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Renommer les composants");
  const dragged = threadOf(sidebar, "t-idle");
  sidebar.pressed(dragged);
  sidebar.pointerMoved({ position: { x: 0, y: 0 }, pressed_button: "left" }, context());
  sidebar.pointerMoved({ position: { x: 0, y: 40 }, pressed_button: "left" }, context());
  sidebar.draggedOver(threadOf(sidebar, "t-work"), "above");
  sidebar.drop(context());
  await eventually(() => threadOf(sidebar, "t-idle").pinnedAt !== null, "the pin");
  assert.equal(sidebar.groups.find(({ id }) => id === "pinned").threads[0].id, "t-idle");
});

test("threads of one group stand together under its name, and a new group is asked by name", async () => {
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Recherche de patients");
  const text = textOf(sidebar.render(context()));
  const at = (title) => text.indexOf(title);
  assert.ok(at("Recherche de patients") < at("Ajouter la recherche par patient") && at("Ajouter la recherche par patient") < at("Pourquoi le fuseau est-il lu deux fois ?") && at("Pourquoi le fuseau est-il lu deux fois ?") < at("Importer les factures de novembre"));
  const menu = new ThreadMenu({ engine: sidebar.engine, threads: [threadOf(sidebar, "t-done")], close: () => {} });
  const press = (label) => click(findByText(menu.render("m", tokens()), label));
  press("Groupe");
  press("Nouveau groupe…");
  menu.field.set_value("Patients");
  press("Créer");
  await shows(sidebar, "Patients");
});

test("a turn stopped by a limit says when it goes on, and can go on by itself", async () => {
  openThread("t-failed");
  const chat = mount(ChatScreen);
  await shows(chat, "Limite « 5 heures » atteinte.");
  click(find(chat.render(context()), "limit-auto"));
  await shows(chat, "Claude reprendra tout seul");
  click(find(chat.render(context()), "limit-resume"));
  await eventually(() => chat.detail.summary.status.kind === "working", "Claude at work again");
});

test("another title is proposed, and the old one is one undo away", async () => {
  openThread("t-side");
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Pourquoi le fuseau");
  regenerateTitle(sidebar.engine, context(), threadOf(sidebar, "t-side"));
  await shows(sidebar, "Titre proposé par Claude");
  await eventually(() => undoOffer(Date.now()) !== null, "the way back");
  undoLastAction(sidebar.engine, context());
  await shows(sidebar, "Pourquoi le fuseau");
});

test("deleting asks first, and leaves the thread shown for another", async () => {
  openThread("t-failed");
  const sidebar = mount(SidebarScreen);
  await shows(sidebar, "Importer les factures");
  const menu = new ThreadMenu({ engine: sidebar.engine, threads: [threadOf(sidebar, "t-failed")], close: () => {} });
  const press = (label) => { const item = menu.render("m", tokens()); click(findByText(item, label)); };
  press("Supprimer");
  assert.ok(threadOf(sidebar, "t-failed"), "nothing is gone yet");
  press("Supprimer pour de bon");
  doConfirmed(sidebar.engine, context());
  await eventually(() => !threadOf(sidebar, "t-failed"), "the thread to go");
  await eventually(() => currentThread() !== "t-failed", "another thread");
});

test("a thread that finishes elsewhere on screen is told once, by toast, sound and badge; one stopped by hand is not", async () => {
  openThread("t-idle");
  const [chat, sidebar] = [mount(ChatScreen), mount(SidebarScreen)];
  await shows(sidebar, "Mettre à jour les dépendances de sécurité");
  await shows(chat, "Renomme les composants");
  const told = () => host.notified.filter(({ title }) => title === "Migrer les vues du tableau de bord");
  await chat.engine.rpc("fake.finish", { id: "t-compact" });
  await eventually(() => told().length > 0, "the alert");
  assert.deepEqual([told().length, told()[0].action.name, host.sounds.at(-1)], [1, "benni-code.open-thread-t-compact", "done"]);
  assert.ok(Number(host.badge) > 0);
  const sounds = host.sounds.length;
  stoppedByHand("t-work");
  await chat.engine.rpc("fake.finish", { id: "t-work" });
  await eventually(() => threadOf(sidebar, "t-work").unread && threadOf(chat, "t-work").unread, "the end");
  assert.equal(host.sounds.length, sounds);
});

test("an engine older than its files is replaced only when nothing is under way, checked again right before", async () => {
  const client = new EngineClient({ engine: folder }, {});
  const asked = [];
  const thread = (kind) => ({ status: { kind }, queued: 0, runningSubagents: 0 });
  let shellNow = { threads: [thread("working")] };
  client.rpc = async (method) => { asked.push(method); };
  client.ask = async () => { asked.push("shell"); return { topics: { shell: { value: shellNow } } }; };
  const show = (threads, at) => { client.state = { epoch: "e", topics: { shell: { rev: 1, value: { threads } } } }; client.renewOldEngine(context(), at); };
  mkdirSync(`${folder}/mods/benni-code/engine`, { recursive: true });
  host.home = folder;
  writeFileSync(`${folder}/mods/benni-code/engine/server.js`, "");
  utimesSync(`${folder}/mods/benni-code/engine/server.js`, new Date(), new Date(Date.now() + 5000));
  const start = Date.now();
  show([thread("working")], start);
  show([thread("idle")], start);
  await eventually(() => asked.length > 0, "the shell to be read again");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(asked, ["shell"], "a thread started meanwhile: the engine stays");
  shellNow = { threads: [thread("idle")] };
  show([thread("idle")], start + 61000);
  await eventually(() => asked.includes("engine.stop"), "the engine to be asked to leave");
});

test("a silent engine is reported, and the panel says what it is for", async () => {
  const lost = new SidebarScreen(new EngineClient({ engine: "/tmp/bf-nobody" }, {}));
  lost.init(context());
  await shows(lost, "Le moteur est arrêté");
  assert.ok(textOf(mount(PanelScreen).render(context())).includes("Rien à afficher ici pour l'instant"));
  assert.deepEqual(host.failures, []);
});

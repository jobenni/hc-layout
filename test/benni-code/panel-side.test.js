// The thread's own tabs of the panel: what opens beside it, what closes, and what each tab shows.

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { click, context, eventually, find, host, textOf, turnEnd } from "./views-host.js";
import { LINKED_TAB, NO_TABS, SERVERS_TAB, closedBy, forgeTab, keptTabs, relabeled, shifted, tabLeft, threadTab, withTab, withoutTabs } from "../../mods/benni-code/views/side-tabs-model.js";
import { forgeTarget } from "../../mods/benni-code/views/side-links-model.js";
import { PanelWatch } from "../../mods/benni-code/views/side-auto-open-model.js";
import { answerForMain } from "../../mods/benni-code/views/side-thread-model.js";
import { withAddress } from "../../mods/benni-code/views/side-lists-model.js";

const { goTo } = await import("../../mods/benni-code/client-navigation.js");
const { choosePreference } = await import("../../mods/benni-code/views/settings-preferences.js");
const { openForgeItem, openSide, openSideThread, sideTabs } = await import("../../mods/benni-code/views/side-open.js");
const { watchPanel } = await import("../../mods/benni-code/views/side-auto-open.js");
const { SideScreen } = await import("../../mods/benni-code/views/side.js");

const pull = (number) => forgeTab("pull", { project: "p", number });
const ids = ({ tabs }) => tabs.map(({ id }) => id);

test("a tab opens once, takes a name that stays, moves and leaves its place to its neighbor", () => {
  let state = [pull(1), pull(2), LINKED_TAB].reduce(withTab, NO_TABS);
  state = withTab(relabeled(state, "pull:p/1", "La mienne"), { ...pull(1), title: "Neuve" });
  assert.deepEqual([ids(state), state.active, state.tabs[0].label, state.tabs[0].title], [["pull:p/1", "pull:p/2", "linked"], "pull:p/1", "La mienne", "Neuve"]);
  assert.deepEqual(ids(shifted(state, "pull:p/1", 1)), ["pull:p/2", "pull:p/1", "linked"]);
  assert.equal(shifted(state, "pull:p/1", -1), state);
  assert.equal(withoutTabs(state, ({ id }) => id === "pull:p/1").active, "pull:p/2");
  assert.deepEqual(withoutTabs(state, () => true), NO_TABS);
});

test("closing the others, those at the right or all counts both kinds of tabs, in the strip's order", () => {
  const strip = [{ id: "diff" }, { id: "files" }, { id: "a", isSide: true }, { id: "b", isSide: true }];
  assert.deepEqual(closedBy("others", strip, "files"), { fixed: ["diff"], side: ["a", "b"] });
  assert.deepEqual(closedBy("right", strip, "a"), { fixed: [], side: ["b"] });
  assert.deepEqual(closedBy("all", strip, "a"), { fixed: ["diff", "files"], side: ["a", "b"] });
  assert.equal(tabLeft(strip, ["files"], "files").id, "a", "the right neighbor");
  assert.equal(tabLeft(strip, ["b"], "b").id, "a", "else the left one");
  assert.equal(tabLeft(strip, ["a"], "files").id, "files", "the one shown stays");
  assert.equal(tabLeft(strip, ["diff", "files", "a", "b"], "a"), null);
});

test("each thread keeps its own tabs, and one without any is forgotten", () => {
  const some = withTab(NO_TABS, LINKED_TAB);
  assert.deepEqual(Object.keys(keptTabs({ a: some }, "b", some)), ["a", "b"]);
  assert.deepEqual(Object.keys(keptTabs({ a: some }, "a", NO_TABS)), []);
});

test("an address of a known repository names its pull request or issue; any other goes to the browser", () => {
  const projects = [{ id: "g", repository: { host: "github", owner: "Moi", name: "un" } }, { id: "z", repository: { host: "azure", owner: "boite/Mon projet", name: "deux" } }, { id: "n", repository: null }];
  const target = (url) => { const found = forgeTarget(url, projects); return found && [found.kind, found.project, found.number]; };
  assert.deepEqual(target("https://github.com/moi/un/pull/12/files#diff"), ["pull", "g", 12]);
  assert.deepEqual(target("https://github.com/moi/un/issues/3"), ["issue", "g", 3]);
  assert.deepEqual(target("https://dev.azure.com/boite/Mon%20projet/_git/deux/pullrequest/7?_a=files"), ["pull", "z", 7]);
  assert.deepEqual(target("https://dev.azure.com/boite/Mon%20projet/_workitems/edit/9"), ["issue", "z", 9]);
  for (const url of ["https://github.com/autre/un/pull/1", "https://github.com/moi/un", "https://exemple.fr/github.com/moi/un/pull/1", "javascript:alert(1)"]) assert.equal(target(url), null, url);
});

const detail = (change = {}) => ({ summary: { id: "t1", project: "p", folder: "/x", pullRequest: null, linkedPullRequests: [], issues: [], status: { kind: "idle" }, unread: false, ...change.summary }, items: change.items ?? [], subagents: change.subagents ?? [], requests: [], queue: [], hasOlder: false, order: [] });
const ended = { kind: "turnEnd", files: [{ path: "a" }] };
const running = { id: "s1", state: "running" };

test("the panel only hears of what comes after the thread was opened", () => {
  const watch = new PanelWatch();
  assert.deepEqual(watch.observe(detail({ items: [ended], subagents: [running] })), [], "its past");
  assert.deepEqual(watch.observe(detail({ items: [ended, ended, { kind: "turnEnd", files: [] }], subagents: [running] })), ["diff"]);
  assert.deepEqual(watch.observe(detail({ items: [ended, ended], subagents: [running, { id: "s2", state: "running" }], summary: { pullRequest: { number: 4 } } })), ["pullRequest", "subagent"]);
  assert.deepEqual(watch.observe(detail({ items: [ended, ended, ended], summary: { id: "t2" } })), [], "another thread");
});

test("a side conversation gives back its last finished answer, quoted", () => {
  assert.equal(answerForMain("Annexe", [{ kind: "assistant", markdown: "Un\ndeux", streaming: false }, { kind: "assistant", markdown: "en cours", streaming: true }]), "D'une discussion annexe, « Annexe » :\n> Un\n> deux\n");
  assert.equal(answerForMain("Annexe", []), null);
  assert.deepEqual(withAddress(["a", "b"], "b"), ["b", "a"]);
});

// ── On screen ─────────────────────────────────────────────────────────────────────────────────────

const LAYOUT = (hidden = false, active = "side") => ({ id: "main-stack", active: "threads", children: [{ id: "chat" }, { id: "panel", hidden, size: { px: 700 }, children: [{ id: "panel-body", active, children: ["panel-start", "diff", "subagents", "side"].map((id) => ({ id })) }] }] });
let asked;
let answers;
let threads;
const engine = () => ({
  owner: undefined, state: { topics: {} }, shell: { projects: [{ id: "p", name: "Un", folder: "/x", repository: null }], threads: [] }, stop() {}, refollow() {},
  thread: (id) => threads[id] ?? null, topic: (name) => (name === "servers:/x" ? { servers: [{ port: 5173, pid: 9, url: "http://localhost:5173", program: "vite" }] } : null), topicProblem: () => null,
  follow(_cx, topicsOf, onChange) { Object.assign(this, { topicsOf, onChange }); },
  async rpc(method, params) { asked.push([method, params]); const answer = answers[method]; return typeof answer === "function" ? answer(params) : answer ?? null; },
  act(cx, method, params, then) { this.rpc(method, params).then((result) => then?.(result, cx)); },
});
beforeEach(() => {
  asked = [];
  host.shared.clear();
  host.ran.length = 0;
  host.layout = LAYOUT();
  threads = { t1: detail({ summary: { pullRequest: { number: 7, title: "Ma branche", state: "open" }, issues: [{ project: "p", number: 3, title: "Un bug", url: "u", state: "open" }] } }), t2: detail({ summary: { id: "t2", title: "Annexe" }, items: [] }) };
  answers = { "forge.repositories": { repositories: [], problems: [] }, "forge.pull": () => new Promise(() => {}), "forge.pull.activity": () => new Promise(() => {}), "forge.pull.viewedFiles": { files: [] } };
  goTo({ kind: "thread", id: "t1" });
});
function mount() {
  const screen = new SideScreen(engine());
  screen.init(context());
  screen.engine.onChange(context());
  return screen;
}
const shown = (screen) => textOf(screen.render(context())).join("\n");
const press = (screen, id) => click(find(screen.render(context()), id));

test("a pull request opens beside the thread, or in its page when the person prefers or nothing can hold it", async () => {
  assert.equal(openForgeItem("pull", { project: "p", number: 7 }), true);
  assert.deepEqual(ids(sideTabs()), ["pull:p/7"]);
  choosePreference("pullOpensIn", "page");
  assert.equal(openForgeItem("pull", { project: "p", number: 8 }), false);
  choosePreference("pullOpensIn", "panel");
  host.layout = { id: "main-stack", active: "threads", children: [] };
  await turnEnd();
  assert.equal(openForgeItem("pull", { project: "p", number: 8 }), false);
  openSideThread({ id: "t2", title: "Annexe" });
  assert.ok(host.ran.some(([name]) => name === "benni-code.moved"), "without the block, a thread takes the conversation's place");
});

test("the linked items lead to their tabs, and closing one shows its neighbor", async () => {
  openSide(LINKED_TAB);
  const screen = mount();
  assert.ok(shown(screen).includes("Ma branche") && shown(screen).includes("Un bug"));
  press(screen, "linked-pull-p-7");
  screen.command("side-asked", context());
  assert.equal(sideTabs().active, "pull:p/7");
  assert.ok(asked.some(([method, params]) => method === "forge.pull" && params.number === 7));
  press(screen, "pull-close");
  assert.deepEqual([ids(sideTabs()), sideTabs().active], [["linked"], "linked"]);
  press(screen, "tab-close-linked");
  assert.deepEqual(host.ran.findLast(([name]) => name === "layout.select"), ["layout.select", { stack: "panel-body", child: "subagents" }], "then a fixed view");
});

test("the servers of the folder open in the browser and stay at hand once stopped", async () => {
  openSide(SERVERS_TAB);
  const screen = mount();
  press(screen, "side-server-5173");
  assert.equal(host.opened.at(-1), "http://localhost:5173");
  screen.engine.topic = () => ({ servers: [] });
  assert.ok(shown(screen).includes("Adresses récentes") && shown(screen).includes("http://localhost:5173"));
});

test("a side conversation is answered from its tab, and a refused message comes back", async () => {
  openSide(threadTab({ id: "t2", title: "Annexe" }));
  const screen = mount();
  assert.ok(screen.engine.topicsOf().includes("thread:t2"));
  assert.ok(shown(screen).includes("Rien n'a encore été dit ici."));
  const { field } = screen.content;
  field.type("Et l'hiver ?");
  field.enter();
  await eventually(() => asked.some(([method]) => method === "thread.send"), "the message");
  assert.deepEqual(asked.find(([method]) => method === "thread.send")[1], { id: "t2", text: "Et l'hiver ?" });
  await eventually(() => field.value() === "", "the field to empty");
  answers["thread.send"] = () => { throw new Error("Moteur arrêté"); };
  field.type("Encore");
  field.enter();
  await eventually(() => shown(screen).includes("Moteur arrêté"), "the refusal");
  assert.equal(field.value(), "Encore");
});

test("news opens a closed panel on it, only when asked, and never moves what is being read", async () => {
  const news = (count) => detail({ items: Array(count).fill(ended) });
  host.layout = LAYOUT(true);
  watchPanel(news(0));
  watchPanel(news(1));
  assert.ok(!host.ran.some(([name]) => name === "layout.show"), "off at first");
  choosePreference("openOnDiff", true);
  watchPanel(news(2));
  assert.ok(host.ran.some(([name, args]) => name === "layout.select" && args.child === "diff") && host.ran.some(([name]) => name === "layout.show"));
  host.ran.length = 0;
  host.layout = LAYOUT(false, "subagents");
  await turnEnd();
  watchPanel(news(3));
  assert.deepEqual(host.ran, []);
});

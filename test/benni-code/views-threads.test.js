// The logic behind the sidebar, the alerts, the palette and the keys. No screen here, except where commands are listed.

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { context } from "./views-host.js";
import { fakeWorld } from "./fake-world.js";

const { NEVER, changeForGroup, groupOf, inverseChange, nextNeedingMe, parseWakeTime, rankBetween, sidebarGroups, statusMark } = await import("../../mods/benni-code/views/sidebar-model.js");
const { AlertWatch, alertOf, alertText, badgeCount } = await import("../../mods/benni-code/views/notifications-model.js");
const { ACTIONS, askedMode, paletteSections, rankOfMatch } = await import("../../mods/benni-code/views/palette-model.js");
const { isWindowCommand } = await import("../../mods/benni-code/client-commands.js");
const { ChatScreen } = await import("../../mods/benni-code/views/chat.js");
const { EngineClient } = await import("../../mods/benni-code/client.js");
after(() => setTimeout(() => process.exit(), 50).unref());

const NOW = Date.parse("2026-12-22T14:00:00+01:00");
const iso = (ms) => new Date(ms).toISOString();
const { shell } = fakeWorld(NOW);
const thread = (id, status = { kind: "idle" }, extra = {}) => ({ ...shell.threads[0], id, title: id, status, unread: false, pinnedAt: null, settledAt: null, snoozedUntil: null, archivedAt: null, updatedAt: iso(NOW - 1000), ...extra });
const waiting = (minutes) => ({ kind: "waiting", since: iso(NOW - minutes * 60000), for: "approval" });

test("who waits comes first, the oldest request on top, even when pinned; a sleeping thread stays asleep", () => {
  const threads = [thread("new", waiting(1)), thread("old", waiting(30), { pinnedAt: iso(NOW) }), thread("asleep", waiting(60), { snoozedUntil: iso(NOW + 1000) }), thread("quiet")];
  const [first] = sidebarGroups({ threads, projects: shell.projects }, { now: NOW });
  assert.deepEqual([first.id, first.threads.map(({ id }) => id)], ["attention", ["old", "new"]]);
});

test("a failure waits for the person until it is seen, and an idle session elsewhere is not at work", () => {
  const failed = { kind: "failed", at: iso(NOW), message: "non" };
  assert.equal(groupOf(thread("a", failed, { unread: true }), NOW), "attention");
  assert.equal(groupOf(thread("a", failed), NOW), "recent");
  const elsewhere = (activity) => thread("a", { kind: "elsewhere", since: iso(NOW), terminal: null, activity });
  assert.deepEqual(["waiting", "working", "idle"].map((activity) => groupOf(elsewhere(activity), NOW)), ["attention", "working", "recent"]);
  assert.equal(statusMark(elsewhere("waiting")).label, "Attend ailleurs");
});

test("a session another program runs stays out of the list, whatever it does, unless a search finds it", () => {
  const threads = [thread("here"), ...["waiting", "working", "idle"].map((activity) => thread(`there-${activity}`, { kind: "elsewhere", since: iso(NOW), terminal: null, activity }))];
  const listed = (query) => sidebarGroups({ threads, projects: shell.projects }, { now: NOW, query }).flatMap((group) => group.threads.map(({ id }) => id));
  assert.deepEqual(listed(""), ["here"]);
  assert.deepEqual(listed("there-working"), ["there-working"]);
});

test("the next thread to look at: requests, then failures, then what finished unseen, never the one shown", () => {
  const threads = [thread("done", { kind: "idle" }, { unread: true }), thread("failed", { kind: "failed", at: iso(NOW), message: "" }, { unread: true }), thread("late", waiting(1)), thread("first", waiting(9)), thread("shown", waiting(99))];
  const order = [];
  for (let left = threads, next = nextNeedingMe(left, "shown", NOW); next; next = nextNeedingMe(left, "shown", NOW)) { order.push(next.id); left = left.filter((one) => one !== next); }
  assert.deepEqual(order, ["first", "late", "failed", "done"]);
  assert.equal(nextNeedingMe([thread("asleep", waiting(1), { snoozedUntil: NEVER }), thread("kept", { kind: "idle" }, { unread: true, settledAt: iso(NOW) })], null, NOW), null);
});

test("a thread dropped between two others stays there until something happens to it", () => {
  const at = (id, minutes) => thread(id, { kind: "idle" }, { updatedAt: iso(NOW - minutes * 60000) });
  const threads = [at("a", 1), at("b", 2), at("c", 3), at("d", 4)];
  const order = (moves, list = threads) => sidebarGroups({ threads: list, projects: shell.projects }, { now: NOW, moves })[0].threads.map(({ id }) => id);
  const others = threads.filter(({ id }) => id !== "d");
  const moves = { d: { group: "recent", rank: rankBetween(others, 1, "recent", {}, NOW), at: NOW } };
  assert.deepEqual(order(moves), ["a", "d", "b", "c"]);
  assert.deepEqual(order({ d: { group: "recent", rank: rankBetween(others, 3, "recent", {}, NOW), at: NOW } }), ["a", "b", "c", "d"]);
  assert.deepEqual(order({ d: { group: "recent", rank: rankBetween(others, 0, "recent", {}, NOW), at: NOW } }), ["d", "a", "b", "c"]);
  const active = threads.map((one) => (one.id === "d" ? { ...one, updatedAt: iso(NOW + 60000) } : one));
  assert.deepEqual(order(moves, active), ["d", "a", "b", "c"]);
});

test("dropping into a group asks for what puts the thread there, and every change has its way back", () => {
  const pinned = thread("a", { kind: "idle" }, { pinnedAt: iso(NOW) });
  assert.deepEqual(changeForGroup(pinned, "settled"), { pinned: false, settled: true });
  assert.deepEqual(changeForGroup(thread("a", { kind: "idle" }, { snoozedUntil: NEVER }), "recent"), { snoozedUntil: null });
  assert.equal(changeForGroup(pinned, "working"), null);
  assert.deepEqual(inverseChange(pinned, { pinned: false, settled: true }), { pinned: true, settled: false });
  assert.deepEqual(inverseChange(thread("a", { kind: "idle" }, { snoozedUntil: "x" }), { snoozedUntil: null, archived: true }), { snoozedUntil: "x", archived: false });
});

test("a wake time is read as people write it", () => {
  const local = (text) => { const found = parseWakeTime(text, NOW); return found && new Date(found).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }); };
  const at = (year, month, day, hour, minute = 0) => new Date(year, month - 1, day, hour, minute).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  assert.equal(parseWakeTime("2h", NOW), iso(NOW + 7200000));
  assert.equal(parseWakeTime("dans 45 min", NOW), iso(NOW + 2700000));
  assert.equal(parseWakeTime("3 jours", NOW), iso(NOW + 3 * 86400000));
  const today = new Date(NOW);
  assert.equal(local("demain 14h30"), at(today.getFullYear(), today.getMonth() + 1, today.getDate() + 1, 14, 30));
  assert.equal(local("à 23h"), at(today.getFullYear(), today.getMonth() + 1, today.getDate(), 23));
  assert.equal(local("à 0h30"), at(today.getFullYear(), today.getMonth() + 1, today.getDate() + 1, 0, 30));
  assert.equal(local("25/12 9:00"), at(2026, 12, 25, 9));
  assert.equal(local("03/01"), at(2027, 1, 3, 9));
  assert.equal(new Date(parseWakeTime("lundi", NOW)).getDay(), 1);
  assert.deepEqual(["", "bientôt", "31/02", "demain 25h", "01/01/2020"].map((text) => parseWakeTime(text, NOW)), [null, null, null, null, null]);
});

test("an alert tells a finish, a failure and each new request, once", () => {
  const busy = { kind: "working", since: iso(NOW) };
  const done = [thread("a", busy), thread("a", { kind: "idle" }, { unread: true })];
  assert.equal(alertOf(...done, NOW), "done");
  assert.equal(alertOf(thread("a", busy), thread("a"), NOW), null, "seen at once");
  assert.equal(alertOf(thread("a", busy), thread("a", waiting(1)), NOW), "needs");
  assert.equal(alertOf(thread("a", waiting(1)), thread("a", waiting(1)), NOW), null, "the same request");
  assert.equal(alertOf(thread("a", waiting(2)), thread("a", waiting(1)), NOW), "needs", "the next request");
  assert.equal(alertOf(thread("a", busy), thread("a", { kind: "failed", at: iso(NOW), message: "" }), NOW), "failed");
  assert.equal(alertOf(undefined, done[1], NOW), null, "a first sighting");
});

test("a snoozed or archived thread is silent, though the engine wakes it at the same time", () => {
  const busy = { kind: "working", since: iso(NOW) };
  const asleep = thread("a", busy, { snoozedUntil: iso(NOW + 60000) });
  assert.equal(alertOf(asleep, thread("a", waiting(0)), NOW), null);
  assert.equal(alertOf(asleep, thread("a", { kind: "idle" }, { unread: true }), NOW), null);
  assert.equal(alertOf(thread("a", busy), thread("a", waiting(0), { archivedAt: iso(NOW) }), NOW), null);
  assert.equal(badgeCount([thread("a", waiting(1)), thread("b", { kind: "idle" }, { unread: true }), thread("c", waiting(1), { snoozedUntil: NEVER }), thread("d", waiting(1), { archivedAt: "x" }), thread("e")], NOW), 2);
});

test("several copies showing the same list, late or out of order, alert once; another engine run starts silent", () => {
  const watch = new AlertWatch();
  const see = (rev, status, extra = {}, epoch = "one") => watch.observe({ epoch, rev, threads: [thread("a", status, extra)], now: NOW }).map(({ kind }) => kind);
  const busy = { kind: "working", since: iso(NOW) };
  const idle = [{ kind: "idle" }, { unread: true }];
  assert.deepEqual([see(1, busy), see(2, ...idle), see(2, ...idle), see(1, busy), see(2, ...idle), see(3, ...idle)], [[], ["done"], [], [], [], []]);
  assert.deepEqual(see(1, waiting(1), {}, "two"), []);
  assert.equal(alertText({ thread: thread("Titre", waiting(1)), kind: "needs" }, "agenda").body, "Claude attend ton autorisation · agenda");
});

test("the palette puts who waits first, finds by words without accents, and > keeps the actions", () => {
  const sections = paletteSections({ shell, mode: "all", query: "", shownThread: "t-work", now: NOW });
  assert.deepEqual(sections.map(({ title }) => title), ["Threads", "Actions"]);
  assert.ok(sections[0].entries.slice(0, 3).every(({ thread: one }) => one.status.kind === "waiting"));
  assert.ok(!sections[0].entries.some(({ thread: one }) => one.id === "t-work"), "not the one shown");
  const found = paletteSections({ shell, mode: "all", query: "creneaux", foundInside: [shell.threads[5]], now: NOW });
  assert.equal(found[0].entries[0].thread.id === "t-work" || found[0].entries[0].thread.id === "t-plan", true);
  assert.equal(found.at(-1).title, "Dans les conversations");
  assert.deepEqual(askedMode("> class", "all"), { mode: "actions", query: "class" });
  assert.deepEqual([rankOfMatch("Classer ce thread", "class"), rankOfMatch("Déclasser", "class"), rankOfMatch("Épingler", "epin"), rankOfMatch("Classer", "épingler")], [0, 1, 0, null]);
});

test("without a thread, the palette offers no action about one", () => {
  const [{ entries }] = paletteSections({ shell, mode: "actions", query: "", shownThread: null, now: NOW });
  assert.ok(entries.length > 5 && entries.every((action) => !action.needsThread));
});

const { METRICS, PERIODS } = await import("../../mods/benni-code/views/usage-model.js");
const { GROUPINGS } = await import("../../mods/benni-code/views/sidebar-model.js");
const KEYS = JSON.parse(readFileSync(new URL("../../keys-t3-code.json", import.meta.url), "utf8"));
const chatCommands = Object.keys(new ChatScreen(new EngineClient({ engine: "/tmp/bf-nobody" }, {})).commands(context()));
/** Those the sidebar and the usage page answer themselves. */
const otherCommands = ["search", ...GROUPINGS.map(({ id }) => `group-by-${id}`), ...[...PERIODS, ...METRICS].map(({ id }) => `usage-${id}`)];
const isKnown = (name) => isWindowCommand(name) || chatCommands.includes(name) || otherCommands.includes(name);

test("the keys only speak for this layout, and each one runs a command that exists", () => {
  assert.deepEqual(Object.keys(KEYS), ["layout:t3-code"]);
  const unknown = Object.entries(KEYS["layout:t3-code"]).filter(([, action]) => !action.startsWith("benni-code.") || !isKnown(action.slice("benni-code.".length)));
  assert.deepEqual(unknown, []);
  assert.ok(!("cmd-shift-l" in KEYS["layout:t3-code"]), "the way back to the other layout stays");
  assert.deepEqual(ACTIONS.filter(({ command }) => command && !isKnown(command)), []);
});

// The mod's commands, from keys.json, Herdr's palette, an alert or our own palette (« benni-code.<name> »). Every
// copy on screen receives each one: those about the window are run by a single copy, the others by their screen.

import { appHome, focused, notify, panes, readTextFile, run } from "herdr";
import { areaBeside, areaWithKeyboard, areasShown, focusArea, noteArea } from "./client-areas.js";
import { currentPlace, goTo, listedThreads, openNewThread, openThread, shownThread, travel } from "./client-navigation.js";
import { latestShell } from "./client.js";
import { lastWorktree, openFreeThread } from "./views/chat-new.js";
import { PAGES, PANEL, PANEL_STACK, SIDEBAR, TERMINAL_DRAWER, THREADS, isShownNode, layoutNode, openPage, openPanelView, openThreads, shownPage, toggleNode } from "./views/chat-panels.js";
import { closeSideTab, isMaximized, isPanelViewShown, reopenLastTab, toggleMaximized } from "./views/diff-tabs.js";
import { openPalette } from "./views/palette-open.js";
import { walkRecent } from "./views/palette-recent.js";
import { HerdrSettings } from "./views/settings-herdr.js";
import { SIDE, sideTabs } from "./views/side-open.js";
import { doConfirmed } from "./views/sidebar-confirm.js";
import { copyText, forkThread, markThreads, openSideChat, referenceOf, regenerateTitle, undoLastAction } from "./views/sidebar-actions.js";
import { nextNeedingMe } from "./views/sidebar-model.js";

/** Whether a text field of ours has the keyboard. */
const typing = { inText: false };
export const setTyping = (inText) => { typing.inText = inText; };

/** Whether the model menu is open: a digit then picks a model, not a thread. */
const modelMenu = { isOpen: false };
export const setModelMenuOpen = (isOpen) => { modelMenu.isOpen = isOpen; };

const isInTerminal = () => !typing.inText && Boolean(focused()?.terminal) && (isShownNode(TERMINAL_DRAWER) || isPanelViewShown("terminals"));

/** The role of the copy that runs the window's commands: one that is on screen, always the same. */
export function commander() {
  if (isShownNode(SIDEBAR)) return "sidebar";
  if (shownPage() !== THREADS) return shownPage();
  if (isShownNode("chat")) return "chat";
  const view = layoutNode(PANEL_STACK)?.active;
  return view === "panel-start" ? "panel" : view;
}

const threadShown = () => latestShell()?.threads.find((thread) => thread.id === shownThread()) ?? null;
/** A command on the thread shown; does nothing without one. */
const onThread = (act) => (engine, cx) => { const thread = threadShown(); if (thread) act(engine, cx, thread); };
const mark = (changeOf) => onThread((engine, cx, thread) => markThreads(engine, cx, [thread], changeOf(thread)));

function openBeside(direction) {
  const ids = listedThreads();
  if (ids.length === 0) return;
  const at = ids.indexOf(shownThread());
  openThread(ids[at < 0 ? 0 : (at + direction + ids.length) % ids.length]);
}

/** Opens the next thread that waits for the person, and says so when there is none. */
export function openNextWaiting(engine, cx) {
  const next = nextNeedingMe(latestShell()?.threads ?? [], shownThread(), Date.now());
  if (!next) return notify({ title: "Aucun autre thread ne t'attend", level: "info", timeout: 2000 });
  openThread(next.id);
  if (next.unread) engine.act(cx, "thread.mark", { id: next.id, read: true });
}

/** The keyboard goes to the next area of the window (1), or the one before (-1). */
function stepArea(direction) {
  const current = isInTerminal() ? "terminals" : areaWithKeyboard() ?? "composer";
  const next = areaBeside(areasShown({ hasThread: shownThread() !== null }), current, direction);
  if (next === null) return;
  if (next !== "terminals") return focusArea(next, true);
  const tab = focused()?.tab;
  const pane = panes().find((one) => one.tab === tab && one.terminal);
  if (!pane) return;
  noteArea("terminals");
  run("pane.focus", { pane: pane.pane });
}

const APPEARANCES = [{ id: null, label: "comme le système" }, { id: "light", label: "claire" }, { id: "dark", label: "sombre" }];
/** Light, dark, then as the system: Herdr's own setting. */
function cycleAppearance(_engine, cx) {
  cx.spawn(async (cx) => {
    const { appearance = null } = JSON.parse(await readTextFile(`${appHome()}/settings.json`) || "{}");
    const next = APPEARANCES[(APPEARANCES.findIndex(({ id }) => id === appearance) + 1) % APPEARANCES.length];
    new HerdrSettings().change({ appearance: next.id }, cx);
    notify({ title: `Apparence ${next.label}`, level: "success", timeout: 1800 });
  });
}

const QUIT_AGAIN_MS = 1500;
let quitAskedAt = 0;
function quitOnSecondPress() {
  if (Date.now() - quitAskedAt < QUIT_AGAIN_MS) return run("app.quit");
  quitAskedAt = Date.now();
  notify({ title: "Appuie encore sur Cmd+Q pour quitter", body: "Les agents continuent sans la fenêtre.", level: "info", timeout: QUIT_AGAIN_MS });
}

/** A new thread where the project's last one worked apart. */
function reopenWorktree() {
  const place = currentPlace();
  const project = threadShown()?.project ?? (place.kind === "new" ? place.project : null) ?? null;
  const folder = lastWorktree(latestShell()?.threads ?? [], project);
  if (folder === null) return notify({ title: "Aucun worktree à reprendre dans ce projet", level: "info", timeout: 2500 });
  goTo({ kind: "new", project, folder });
}

function closeFront() {
  if (shownPage() !== THREADS) return openThreads();
  if (!isShownNode(PANEL)) return;
  const tab = isPanelViewShown(SIDE) ? sideTabs().active : null;
  if (tab !== null) return closeSideTab(tab);
  if (isMaximized()) toggleMaximized();
  run("layout.hide", { id: PANEL });
}

const COMMANDS = {
  palette: (engine) => openPalette(engine, "all"),
  "palette-actions": (engine) => openPalette(engine, "actions"),
  "palette-files": (engine) => openPalette(engine, "files"),
  "palette-content": (engine) => openPalette(engine, "content"),
  "new-thread-free": () => openFreeThread(),
  "previous-worktree": reopenWorktree,
  "palette-themes": (engine) => openPalette(engine, "themes"),
  "new-thread": () => openNewThread(threadShown()?.project ?? null),
  "new-thread-checkout": () => goTo({ kind: "new", project: threadShown()?.project ?? null, workspace: "checkout" }),
  "panel-subagents": () => openPanelView("subagents"),
  "next-thread": () => openBeside(1),
  "previous-thread": () => openBeside(-1),
  "next-waiting": openNextWaiting,
  "recent-thread": (engine, cx) => walkRecent(engine, cx, 1),
  "recent-thread-back": (engine, cx) => walkRecent(engine, cx, -1),
  "next-area": () => stepArea(1),
  "previous-area": () => stepArea(-1),
  "split-down": () => { if (!isShownNode(TERMINAL_DRAWER)) toggleNode(TERMINAL_DRAWER); },
  "cycle-appearance": cycleAppearance,
  quit: quitOnSecondPress,
  confirmed: doConfirmed,
  back: () => travel(-1),
  forward: () => travel(1),
  undo: undoLastAction,
  "toggle-panel": () => toggleNode(PANEL),
  "maximize-panel": () => { if (!isShownNode(PANEL)) toggleNode(PANEL); toggleMaximized(); },
  "toggle-terminals": () => toggleNode(TERMINAL_DRAWER),
  "panel-new": () => openPanelView("panel-start"),
  "reopen-tab": () => reopenLastTab(),
  diff: () => (isPanelViewShown("diff") ? toggleNode(PANEL) : openPanelView("diff")),
  close: closeFront,
  settle: mark((thread) => ({ settled: !thread.settledAt })),
  pin: mark((thread) => ({ pinned: !thread.pinnedAt })),
  archive: mark(() => ({ archived: true })),
  "regenerate-title": onThread(regenerateTitle),
  "toggle-read": mark((thread) => ({ read: thread.unread })),
  fork: onThread((engine, cx, thread) => forkThread(engine, cx, thread.id)),
  "side-chat": onThread((engine, cx, thread) => openSideChat(engine, cx, thread.id)),
  "restart-session": onThread((engine, cx, thread) => engine.act(cx, "thread.stop", { id: thread.id }, () => notify({ title: "Session arrêtée", body: "Elle reprendra à ton prochain message.", level: "success", timeout: 2500 }))),
  "copy-reference": onThread((_engine, cx, thread) => copyText(cx, referenceOf(thread), "Référence")),
  "copy-pull-request": onThread((_engine, cx, thread) => { if (thread.pullRequest) copyText(cx, `#${thread.pullRequest.number}`, "Numéro de pull request"); }),
};
const PREFIXED = {
  "open-thread-": (id) => (engine, cx) => { openThread(id); engine.act(cx, "thread.mark", { id, read: true }); },
  "new-thread-in-": (id) => () => openNewThread(id),
  "jump-": (place) => () => { const id = listedThreads()[Number(place) - 1]; if (id) openThread(id); },
  "page-": (id) => () => { if (PAGES.some((page) => page.id === id)) openPage(id); },
};

/** What the same key does while a terminal has the keyboard, as everywhere in Herdr. */
const IN_TERMINAL = {
  "new-thread": () => run("tab.new"),
  "panel-new": () => run("tab.new"),
  close: () => run("pane.close"),
  diff: () => run("pane.split", { direction: "right" }),
  "split-down": () => run("pane.split", { direction: "down" }),
  find: () => run("terminal.search"),
  "steer-first": () => run("pane.zoom"),
  "next-thread": () => run("tab.next"),
  "previous-thread": () => run("tab.prev"),
  "jump-": (place) => () => run("tab.select", { index: Number(place) }),
};

/** The letters a page answers to while none of its fields has the keyboard: role → key → the page's own command. */
export const PAGE_KEYS = { usage: { c: "usage-cost", t: "usage-tokens", l: "usage-limits" } };

function lookUp(table, prefixed, name) {
  if (Object.hasOwn(table, name)) return table[name];
  const prefix = Object.keys(prefixed).find((one) => one.endsWith("-") && name.startsWith(one));
  return prefix ? prefixed[prefix](name.slice(prefix.length)) : null;
}

export const isWindowCommand = (name) => lookUp(COMMANDS, PREFIXED, name) !== null;

/** Hands one command to who runs it. `copy` is { role, screen, engine }. */
export function runCommand(name, { role, screen, engine }, cx) {
  if (modelMenu.isOpen && name.startsWith("jump-")) return screen.command?.(name.replace("jump-", "pick-model-"), cx);
  const inTerminal = isInTerminal() ? lookUp(IN_TERMINAL, IN_TERMINAL, name) : null;
  const command = inTerminal ?? lookUp(COMMANDS, PREFIXED, name);
  if (!command) return screen.command?.(name, cx);
  if (role === commander()) command(engine, cx);
}

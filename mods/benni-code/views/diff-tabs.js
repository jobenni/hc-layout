// What the right panel's views share: the tab strip, the bar under it, and a base that follows the thread shown.
//
//   panelFrame(active, t, children, engine)   the panel: tabs, then the view's own rows
//   toolbar(id, t)                            the 40 px line under the tabs
//   ThreadPanel                               a screen that knows the thread shown, its folder, and when they change

import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { exec, layout, notify, run, setShared, shared } from "herdr";
import { currentPlace, shownThread } from "../client-navigation.js";
import { threadTopic } from "../client-state.js";
import { iconButton } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT } from "../ui/tokens.js";
import { PANEL, PANEL_STACK, PANEL_VIEWS, THREADS, inLayout, isShownNode, layoutNode, openPanelView, shownPage } from "./chat-panels.js";
import { maximizedLayout, restoredLayout } from "./diff-layout.js";
import { NO_CHOICES, arrangedTabs, closedTab, movedTab, openedTab, renamedTab } from "./panel-tabs-model.js";
import { SIDE, SIDE_ASKED, canOpenSide, keepSideTabs, openSide, sideTabs } from "./side-open.js";
import { LINKED_TAB, SERVERS_TAB, closedBy, relabeled, shifted, tabLeft, threadTab, withoutTabs } from "./side-tabs-model.js";

const CHAT = "chat";
const WIDTH_FIRST = 540;
/** The panel's own { size, max } before it was maximized. */
let panelBefore = null;

/** Icons this lot adds, beside its views. */
const panelIcon = (name, size = 14, color = null) => svg(`mods/benni-code/views/diff-icons/${name}.svg`).size(size).flex_none().when(color !== null, (el) => el.text_color(color));

export const isMaximized = () => layoutNode(CHAT)?.hidden === true;

/** Not run("layout.set"): Herdr refuses a mod's argument nested deeper than 16 levels, and a layout is. */
export async function setLayout(tree) {
  const set = await exec("herdr-app", ["do", "layout.set", JSON.stringify({ layout: tree })]);
  if (set.code !== 0) throw new Error((set.stderr || set.stdout).trim().slice(0, 200));
}

export async function toggleMaximized() {
  const nodes = { panel: PANEL, chat: CHAT };
  if (isMaximized()) return setLayout(restoredLayout(layout(), nodes, panelBefore));
  const { size, max } = layoutNode(PANEL);
  panelBefore = { size, max };
  return setLayout(maximizedLayout(layout(), nodes));
}

async function closePanel() {
  if (isMaximized()) await toggleMaximized();
  run("layout.hide", { id: PANEL });
}

const pressed = (action) => (cx) => cx.spawn(async () => {
  try { await action(); } catch (error) { notify({ title: "Le panneau n'a pas bougé", body: error.message, level: "error" }); }
});

export const isPanelViewShown = (id) => shownPage() === THREADS && isShownNode(PANEL) && layoutNode(PANEL_STACK, layout())?.active === id;

/** The narrowest panel where every tab is named; below, only the shown one is. */
const NAMED_TABS_FIT = 640;

const TABS_KEY = "benni-code.panelTabs";
const choices = () => ({ ...NO_CHOICES, ...shared(TABS_KEY) });
const keep = (next) => setShared(TABS_KEY, next);
/** What is open over the strip of the copy on screen: a tab's menu, the « + » menu, or a name being typed. */
const strip = { menu: null, field: null };
/** What was closed last, the latest at the end: ids of fixed views, and side tabs whole. */
const closedLately = [];

/** Shows a view, opening its tab again if it was closed. */
export function showTab(id) {
  if (choices().closed.includes(id)) keep(openedTab(choices(), id));
  openPanelView(id);
}

function showSideTab(tab) {
  keepSideTabs({ ...sideTabs(), active: tab.id });
  openPanelView(SIDE);
  run(`benni-code.${SIDE_ASKED}`);
}

const showAny = (tab) => (tab.isSide ? showSideTab(tab) : openPanelView(tab.id));

/** Opens again the tab closed last. */
export function reopenLastTab() {
  const last = closedLately.pop() ?? choices().closed.at(-1);
  if (typeof last === "string") showTab(last);
  else if (last) openSide(last);
}

/** Every tab of the strip, in order: the fixed views still open, then the thread's own. `active` always shows. */
function stripTabs(active) {
  const fixed = arrangedTabs(inLayout(PANEL_VIEWS), choices()).filter(({ id, isClosed }) => !isClosed || id === active);
  return [...fixed.map((view) => ({ ...view, isSide: false })), ...(canOpenSide() ? sideTabs().tabs.map((tab) => ({ ...tab, isSide: true })) : [])];
}

const shownTabId = (active) => (active === SIDE ? sideTabs().active : active);

/** `which`: "one", "others", "right" or "all", counted from the tab `id`. */
function closeTabs(which, id, active) {
  const tabs = stripTabs(active);
  const gone = closedBy(which, tabs, id);
  const next = tabLeft(tabs, [...gone.fixed, ...gone.side], shownTabId(active));
  closedLately.push(...gone.fixed, ...sideTabs().tabs.filter((tab) => gone.side.includes(tab.id)));
  if (gone.fixed.length > 0) keep(gone.fixed.reduce(closedTab, choices()));
  if (gone.side.length > 0) keepSideTabs(withoutTabs(sideTabs(), (tab) => gone.side.includes(tab.id)));
  if (next?.id === shownTabId(active)) return;
  if (next) return showAny(next);
  openPanelView("panel-start");
  if (which === "all") closePanel().catch((error) => notify({ title: "Le panneau n'a pas bougé", body: error.message, level: "error" }));
}

export const closeSideTab = (id) => closeTabs("one", id, SIDE);

function startTabName(view, cx) {
  const input = InputState.new({ value: view.label });
  const finish = (cx) => {
    if (strip.field?.input !== input) return;
    strip.field = null;
    if (view.isSide) keepSideTabs(relabeled(sideTabs(), view.id, input.value()));
    else {
      const own = PANEL_VIEWS.find(({ id }) => id === view.id).label;
      keep(renamedTab(choices(), view.id, input.value().trim() === own ? "" : input.value()));
    }
    cx.notify();
  };
  input.on("submit", (_event, cx) => finish(cx));
  input.on("blur", (_event, cx) => finish(cx));
  strip.field = { id: view.id, input };
  cx.timer.after(30, () => input.focus());
  cx.notify();
}

function moveItem(view, by) {
  if (view.isSide) { const next = shifted(sideTabs(), view.id, by); return { disabled: next.tabs === sideTabs().tabs, run: () => keepSideTabs(next) }; }
  const next = movedTab(inLayout(PANEL_VIEWS), choices(), view.id, by);
  return { disabled: next.order === choices().order, run: () => keep(next) };
}

function tabMenu(view, active, t) {
  const tabs = stripTabs(active);
  const at = tabs.findIndex(({ id }) => id === view.id);
  const close = (cx) => { strip.menu = null; cx.notify(); };
  return menuSurface(`tab-menu-${view.id}`, t, [
    { label: "Renommer", icon: "pencil", run: (cx) => startTabName(view, cx) },
    { label: "Déplacer à gauche", icon: "arrow-left", ...moveItem(view, -1) },
    { label: "Déplacer à droite", icon: "arrow-right", ...moveItem(view, 1) },
    "separator",
    { label: "Fermer l'onglet", icon: "x", run: () => closeTabs("one", view.id, active) },
    { label: "Fermer les autres", disabled: tabs.length < 2, run: () => closeTabs("others", view.id, active) },
    { label: "Fermer ceux de droite", disabled: at === tabs.length - 1, run: () => closeTabs("right", view.id, active) },
    { label: "Tout fermer", run: () => closeTabs("all", view.id, active) },
  ], close, { width: 200 });
}

function tab(view, active, isNamed, t) {
  const on = view.id === shownTabId(active);
  if (strip.field?.id === view.id) return h_flex().h(26).w(130).px(6).flex_none().items_center().rounded(RADIUS.md).border_1().border_color(t.primary).text_size(TEXT.note).child(Input.new(strip.field.input));
  const face = h_flex().id(`tab-${view.id}`).h(26).px(8).gap(6).flex_none().max_w(170).items_center().rounded(RADIUS.md).text_size(TEXT.note).text_color(on ? t.foreground : t.muted).tooltip(`${view.title ?? view.label} (clic droit : renommer, déplacer, fermer)`)
    .on_mouse_down("right", (_event, cx) => { cx.stop_propagation(); strip.menu = view.id; cx.notify(); })
    .when(on, (el) => el.bg(t.accent))
    .when(!on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_event, cx) => { cx.stop_propagation(); showAny(view); }))
    .child(icon(view.icon, 14)).when(on || isNamed || view.isSide, (el) => el.child(div().min_w(0).truncate().child(view.label)))
    .when(on && view.isSide, (el) => el.child(iconButton(`tab-close-${view.id}`, "x", "Fermer l'onglet", t, () => closeTabs("one", view.id, active), { size: 16, glyph: 11 })));
  return popover(`tab-popover-${view.id}`, face, strip.menu === view.id ? tabMenu(view, active, t) : null, (cx) => { strip.menu = null; cx.notify(); });
}

/** A copy of the thread shown, in its own tab: what is asked there stays out of the thread. */
const startSideChat = (engine) => (cx) => engine.act(cx, "thread.fork", { id: shownThread() }, ({ id }) => openSide(threadTab({ id, title: "Discussion annexe" })));

/** What a new tab can be: the fixed views that were closed, then what a thread keeps beside itself. */
function newTab(engine, t) {
  const closed = arrangedTabs(inLayout(PANEL_VIEWS), choices()).filter(({ isClosed }) => isClosed);
  const canAsk = shownThread() !== null && canOpenSide();
  const items = [
    ...closed.map((view) => ({ label: view.label, icon: view.icon, run: () => showTab(view.id) })),
    ...(closed.length > 0 && canAsk ? ["separator"] : []),
    ...(canAsk ? [
      ...(engine ? [{ label: "Discussion annexe", detail: "Une question à part, avec le même contexte", icon: "messages-square", run: startSideChat(engine) }] : []),
      { label: "Éléments liés", detail: "Les pull requests et issues du thread", icon: "link", run: () => openSide(LINKED_TAB) },
      { label: "Serveurs", detail: "Ceux du dossier, et les adresses récentes", icon: "globe", run: () => openSide(SERVERS_TAB) },
    ] : []),
  ];
  if (items.length === 0) return [];
  const close = (cx) => { strip.menu = null; cx.notify(); };
  const trigger = iconButton("tab-new", "plus", "Ouvrir un onglet", t, (cx) => { strip.menu = strip.menu === "new" ? null : "new"; cx.notify(); }, { size: 26 });
  return [popover("tab-new-popover", trigger, strip.menu === "new" ? menuSurface("tab-new-menu", t, items, close, { width: 250 }) : null, close)];
}

/** The strip itself: `active` is the block shown, null on the start page. `engine` offers what needs one. */
export function tabStrip(active, t, isNamed = false, engine = null) {
  return h_flex().flex_1().min_w(0).gap(3).items_center()
    .child(h_flex().id("tab-strip").min_w(0).gap(3).items_center().overflow_x_scroll().children(stripTabs(active).map((view) => tab(view, active, isNamed, t))))
    .children(newTab(engine, t));
}

/** The panel's width before it was ever drawn: views then lay out right from their first frame. */
export const expectedWidth = () => layoutNode(PANEL)?.size?.px ?? WIDTH_FIRST;

export function panelFrame(active, t, children, engine = null) {
  const big = isMaximized();
  const isNamed = big || expectedWidth() >= NAMED_TABS_FIT;
  return v_flex().id(`panel-${active}`).size_full().bg(t.background).text_color(t.foreground).text_size(TEXT.row).border_l_1().border_color(t.border)
    .child(h_flex().h(TOPBAR_HEIGHT).w_full().pl(8).pr(12).gap(4).flex_none().items_center().border_b_1().border_color(t.border)
      .child(tabStrip(active, t, isNamed, engine))
      .child(iconButton("panel-maximize", big ? "minimize-2" : "maximize-2", big ? "Réduire le panneau" : "Agrandir le panneau", t, pressed(toggleMaximized), { size: 26 }))
      .child(iconButton("panel-close", "x", "Fermer le panneau", t, pressed(closePanel), { size: 26 })))
    .children(children);
}

export const toolbar = (id, t) => h_flex().id(id).h(40).w_full().px(8).gap(2).flex_none().items_center().border_b_1().border_color(t.borderSoft);

/** An icon of this lot as a button; `on` keeps it lit. */
export function toolButton(id, glyph, hint, t, onPress, { on = false, disabled = false, size = 26 } = {}) {
  return h_flex().id(id).size(size).flex_none().items_center().justify_center().rounded(RADIUS.md).tooltip(hint).text_color(on ? t.foreground : t.muted)
    .when(on, (el) => el.bg(t.pressed)).when(disabled, (el) => el.opacity(0.35))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_event, cx) => { cx.stop_propagation(); onPress(cx); }))
    .child(panelIcon(glyph));
}

/**
 * A view of the thread shown. A subclass gives:
 *   extraTopics()        engine topics it needs beside the thread
 *   folderChanged(cx)    the thread shown works elsewhere: forget what was read
 *   updated(cx)          an answer came (optional)
 *   started(cx)          once, at the end of init (optional)
 */
export class ThreadPanel {
  constructor(engine) {
    this.engine = engine;
    this.folder = null;
  }

  init(cx) {
    this.place = currentPlace();
    this.topics = this.wantedTopics();
    this.started?.(cx);
    this.engine.follow(cx, () => this.topics, (cx) => this.heard(cx));
  }

  get threadId() { return shownThread(); }
  get detail() { return this.engine.thread(this.threadId); }
  get summary() { return this.detail?.summary ?? this.engine.shell?.threads.find(({ id }) => id === this.threadId) ?? null; }
  get project() {
    const id = this.summary?.project ?? (this.place.kind === "new" ? this.place.project : null);
    return this.engine.shell?.projects.find((project) => project.id === id) ?? null;
  }

  wantedTopics() {
    return ["shell", ...(this.threadId ? [threadTopic(this.threadId)] : []), ...this.extraTopics()];
  }

  extraTopics() { return []; }

  /** Hidden, this copy got no command: it notices a move at the next answer. */
  heard(cx) {
    if (this.place !== currentPlace()) return this.moved(cx);
    this.followFolder(cx);
    this.updated?.(cx);
    this.followTopics(cx);
  }

  moved(cx) {
    this.place = currentPlace();
    this.followFolder(cx);
    this.threadChanged?.(cx);
    this.updated?.(cx);
    this.followTopics(cx);
  }

  followFolder(cx) {
    const folder = this.summary?.folder ?? this.project?.folder ?? null;
    if (folder === this.folder) return;
    this.folder = folder;
    this.folderChanged(cx);
  }

  followTopics(cx) {
    const wanted = this.wantedTopics();
    if (wanted.join() === this.topics.join()) return;
    this.topics = wanted;
    this.engine.refollow(cx);
  }

}

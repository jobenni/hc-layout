// The threads of every project: search, project filter, new thread, drafts, then the groups, who waits for the
// person first. Rows can be selected together (Cmd-click, Shift-click) and dragged into another place or group.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { notify, pickFolder, run, terminals, updates, window as appWindow } from "herdr";
import { areaWithKeyboard, confirmArea, focusArea, noteArea } from "../client-areas.js";
import { canStep } from "../client-history.js";
import { addToComposer, carryThread, currentPlace, openNewThread, openThread, setListedThreads, shownThread, tellCopies, travel } from "../client-navigation.js";
import { button, countLabel, emptyState, iconButton, notice, scrollArea, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { baseName } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, pointerMenu, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT, tokens, zoomOf } from "../ui/tokens.js";
import { PAGES, SIDEBAR, THREADS, inLayout, openPage, shownPage, toggleNode } from "./chat-panels.js";
import { dropDraft, listDrafts, newThreadDrafts } from "./composer-drafts.js";
import { watchThreads } from "./notifications.js";
import { UNDO_SHOWN_MS, markThreads, titleField, undoLastAction, undoOffer } from "./sidebar-actions.js";
import { iconOfGroup, noteSearch, pastSearches, pickableProjects, projectOrder, rowDetails, shownAccounts, sideChats } from "./sidebar-choices.js";
import { choosePreference, preference } from "./settings-preferences.js";
import { ThreadMenu } from "./sidebar-menu.js";
import { GROUPINGS, ROW_DETAILS, canReorder, changeForGroup, clustered, folderState, groupColor, needsMe, nextNeedingMe, placedProject, rankBetween, rowsBetween, sameThreadRow, sidebarGroups, terminalsOf, wokenEarly } from "./sidebar-model.js";
import { ThreadRow, dropLine, projectTile } from "./sidebar-row.js";

const AGE_REFRESH_MS = 30000;
/** updates() and terminals() turn everything Herdr knows of them into objects: too slow to ask at each draw. */
const UPDATE_FIRST_READ_MS = 10000;
const UPDATE_READ_MS = 600000;
const TERMINALS_READ_MS = 5000;
const PAGE = 25;
const FOLDER_PAGE = 8;
const TRAFFIC_LIGHTS_WIDTH = 78;
const PROJECTS_KEY = "sidebar.projects";
const GROUPING_KEY = "sidebar.grouping";
const FOLDED_KEY = "sidebar.folded";
const MOVES_KEY = "sidebar.moves";
const FOLDED_GROUPS_KEY = "sidebar.foldedGroups";
const FOLDED_AT_FIRST = ["snoozed", "settled"];
/** How far the pointer goes, pressed, before a click becomes a drag. */
const DRAG_FROM_PX = 6;
const SEARCH_INSIDE_FROM = 3;
const SEARCH_WAIT_MS = 350;
const ROW_FACTS = ["projectName", "isUnderItsProject", "card", "active", "minute", "selected", "cursor", "hasDraft", "details", "terminals", "isWoken", "drop", "dragging", "keyMenu", "keyField"];
const SEARCH_CONTEXT = "BenniSidebarSearch";
const PAGE_OF_ROWS = 8;
const CLONE_STEPS = { connect: "Connexion", count: "Comptage", compress: "Compression", receive: "Téléchargement", resolve: "Assemblage", checkout: "Écriture des fichiers" };
let keysAreBound = false;
/** Threads that something woke before their hour, until they are opened. */
const woken = new Set();

export class SidebarScreen {
  constructor(engine) {
    this.engine = engine;
    this.query = "";
    this.foundInside = null;
    /** The projects shown, none for all of them. */
    this.chosenProjects = JSON.parse(localStorage.getItem(PROJECTS_KEY) ?? "[]");
    this.grouping = localStorage.getItem(GROUPING_KEY) ?? "state";
    this.folded = new Set(JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "null") ?? FOLDED_AT_FIRST);
    this.moves = JSON.parse(localStorage.getItem(MOVES_KEY) ?? "{}");
    this.foldedGroups = new Set(JSON.parse(localStorage.getItem(FOLDED_GROUPS_KEY) ?? "[]"));
    this.limits = {};
    this.projectMenu = false;
    this.selectionMenu = null;
    this.groups = [];
    this.selected = new Set();
    /** The thread a Shift-click selects from. */
    this.anchor = null;
    /** { thread, from: Point | null, moved, over: { group, id, side } | null } while the button is down on a row. */
    this.drag = null;
    /** Thread id → { facts, view }: the rows shown, retained between renders. */
    this.rows = new Map();
    /** The thread the arrows stand on, null while the keyboard is elsewhere. */
    this.cursor = null;
    /** What a key opened on that row: { id, menu: { list } | null, field: InputState | null }. */
    this.onCursor = null;
    /** { change, from, ids } while the button of a row is held and takes the rows it goes over. */
    this.sweep = null;
    /** { id, moved, over: { id, side } | null } while a project's folder is dragged. */
    this.folderDrag = null;
    /** The menu of a group's name or of a project's folder: { at, id, render(t) }. */
    this.headingMenu = null;
    this.childIds = [];
    /** Herdr's newer version, as last read. */
    this.update = { ready: null, available: null };
    this.terminals = { list: [], readAt: 0 };
    /** The failed clones put away. */
    this.clonesSeen = new Set();
  }

  init(cx) {
    if (!keysAreBound) {
      keysAreBound = true;
      cx.bind_keys(["down", "up", "escape"].map((key) => ({ keystroke: key, action: `benni_search_${key}`, context: `${SEARCH_CONTEXT} > Input` })));
    }
    this.keyboard = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.search = InputState.new({ placeholder: "Rechercher" });
    this.search.on("focus", (_event, cx) => { this.isSearching = true; noteArea("search"); cx.notify(); });
    this.search.on("blur", (_event, cx) => { cx.timer.after(150, (cx) => { this.isSearching = false; cx.notify(); }); });
    this.search.on("change", (_event, cx) => this.searchFor(this.search.value(), cx));
    this.search.on("submit", (_event, cx) => { const first = this.groups[0]?.threads[0]; if (first) { noteSearch(this.query); this.show(first, cx); } });
    this.engine.follow(cx, () => ["shell", "clones"], (cx) => { watchThreads(this.engine); this.followClones(); this.arrange(cx); });
    cx.timer.after(UPDATE_FIRST_READ_MS, (cx) => this.readUpdate(cx));
    cx.timer.every(UPDATE_READ_MS, (cx) => this.readUpdate(cx));
    cx.timer.every(AGE_REFRESH_MS, (cx) => { if (appWindow()?.visible !== false) this.changed(cx); });
  }

  get clones() { return this.engine.topic("clones")?.clones ?? []; }

  /** Says once that a clone is over: the row goes, and its project is there. */
  followClones() {
    const running = new Set(this.clones.filter(({ state }) => state.kind === "running").map(({ id }) => id));
    for (const { id, folder, state } of this.clones) {
      if (state.kind === "done" && this.cloning?.has(id)) notify({ title: `« ${baseName(folder)} » est cloné`, body: "Clique pour y démarrer un thread.", level: "success", action: { name: `benni-code.new-thread-in-${state.project}` } });
    }
    this.cloning = running;
  }

  /** The project a new thread goes to when the list shows a single one. */
  get onlyProject() { return this.chosenProjects.length === 1 ? this.chosenProjects[0] : null; }

  changed(cx) {
    this.arrange(cx);
    cx.notify();
  }

  /** The row of the thread shown lights up. */
  moved(cx) {
    this.cursor = null;
    this.onCursor = null;
    this.arrange(cx);
  }

  /** A draft came or went, or an action can be undone. */
  sharedChanged(cx) {
    if (this.cursor !== null && areaWithKeyboard() !== "sidebar") this.cursor = null;
    this.arrange(cx);
    if (undoOffer(Date.now())) cx.timer.after(UNDO_SHOWN_MS + 50, (cx) => cx.notify());
  }

  command(name, cx) {
    if (name === "search") this.search.focus();
    if (name === "close-menus") Object.assign(this, { projectMenu: false, headingMenu: null, selectionMenu: null });
    if (name === "focus-sidebar") this.takeKeyboard(cx);
    if (name === "rename" && this.hasKeyboard) this.renameAtCursor(cx);
    const grouping = GROUPINGS.find(({ id }) => name === `group-by-${id}`);
    if (grouping) this.groupBy(grouping.id, cx);
  }

  groupBy(id, cx) {
    this.grouping = id;
    this.limits = {};
    localStorage.setItem(GROUPING_KEY, id);
    this.changed(cx);
  }

  /** Titles at once; what was said inside the threads as soon as the engine has read them. */
  searchFor(query, cx) {
    this.query = query;
    this.foundInside = null;
    this.limits = {};
    this.changed(cx);
    if (query.trim().length < SEARCH_INSIDE_FROM) return;
    cx.timer.after(SEARCH_WAIT_MS, (cx) => {
      if (this.query !== query) return;
      this.engine.act(cx, "thread.search", { query, ...(this.onlyProject ? { project: this.onlyProject } : {}) }, ({ threads }, cx) => {
        if (this.query !== query) return;
        this.foundInside = threads;
        this.changed(cx);
      });
    });
  }

  show(thread, cx) {
    woken.delete(thread.id);
    if (this.foundInside !== null) noteSearch(this.query);
    openThread(thread.id);
    if (thread.unread) this.engine.act(cx, "thread.mark", { id: thread.id, read: true });
  }

  // A row is a view of its own: its events may not touch the other rows, nor redraw the sidebar. What they change
  // is drawn when the « changed » command comes back to this copy.

  /** A click on a row: opens it, or changes the selection with Cmd or Shift. */
  open(thread, event, cx) {
    if (this.dragJustEnded) return;
    if (event.modifiers?.platform) {
      if (!this.selected.delete(thread.id)) this.selected.add(thread.id);
      this.anchor = thread.id;
      return tellCopies();
    }
    if (event.modifiers?.shift) {
      this.selectThrough(thread.id);
      return tellCopies();
    }
    this.anchor = thread.id;
    this.unselect();
    this.show(thread, cx);
  }

  selectThrough(id) {
    const shown = this.shownThreads().map((thread) => thread.id);
    const from = [this.anchor, shownThread(), id].find((one) => shown.includes(one));
    for (const one of rowsBetween(shown, from, id)) this.selected.add(one);
  }

  unselect() {
    if (this.selected.size === 0) return;
    this.selected.clear();
    tellCopies();
  }

  chosen() {
    return this.engine.shell?.threads.filter(({ id }) => this.selected.has(id)) ?? [];
  }

  /** The threads a right-click acts on: the selection when that row is in it. */
  chosenWith(thread) {
    return this.selected.has(thread.id) ? this.chosen() : [thread];
  }

  dropFiles(thread, paths) {
    openThread(thread.id);
    addToComposer("", paths);
  }

  // ── The keyboard ────────────────────────────────────────────────────────────────────────────

  get hasKeyboard() { return areaWithKeyboard() === "sidebar" && this.cursor !== null; }

  takeKeyboard(cx) {
    confirmArea("sidebar");
    const shown = this.shownThreads().map(({ id }) => id);
    this.cursor = [this.cursor, shownThread()].find((id) => shown.includes(id)) ?? shown[0] ?? null;
    this.changed(cx);
    cx.timer.after(30, () => this.keyboard.focus());
  }

  moveCursor(by, { extend = false } = {}, cx) {
    const shown = this.shownThreads().map(({ id }) => id);
    if (shown.length === 0) return;
    const at = shown.indexOf(this.cursor);
    if (extend && !this.selected.has(this.cursor)) { this.anchor = this.cursor; this.selected.add(this.cursor); }
    this.cursor = shown[Math.min(shown.length - 1, Math.max(0, at + by))];
    if (extend) this.selected.add(this.cursor);
    this.changed(cx);
    const child = this.childIds.indexOf(this.cursor);
    if (child >= 0) this.scroll.scroll_to_item(child);
  }

  get threadAtCursor() { return this.engine.shell?.threads.find(({ id }) => id === this.cursor) ?? this.foundInside?.find(({ id }) => id === this.cursor) ?? null; }

  renameAtCursor(cx) {
    const thread = this.threadAtCursor;
    if (!thread) return;
    const back = (title, cx) => { this.onCursor = null; if (title) markThreads(this.engine, cx, [thread], { title }); this.takeKeyboard(cx); };
    this.onCursor = { id: thread.id, menu: null, field: titleField(thread, back, cx) };
    this.changed(cx);
  }

  openMenuAtCursor(cx) {
    const thread = this.threadAtCursor;
    if (!thread) return;
    const threads = this.chosenWith(thread);
    const list = new ThreadMenu({ engine: this.engine, threads, rename: threads.length === 1 ? (cx) => this.renameAtCursor(cx) : null, close: () => { this.onCursor = null; tellCopies(); } });
    list.press("down", cx);
    this.onCursor = { id: thread.id, menu: { list }, field: null };
    this.changed(cx);
  }

  keyPressed({ key, modifiers }, cx) {
    if (this.onCursor?.field) return;
    const menu = this.onCursor?.menu?.list;
    if (menu) {
      if (menu.press(key, cx) && this.onCursor?.menu) this.onCursor.menu = { list: menu };
      cx.stop_propagation();
      return this.changed(cx);
    }
    const steps = { up: -1, down: 1, pageup: -PAGE_OF_ROWS, pagedown: PAGE_OF_ROWS, home: -Infinity, end: Infinity };
    const thread = this.threadAtCursor;
    if (key in steps) this.moveCursor(steps[key], { extend: modifiers.shift }, cx);
    else if (key === "enter" && thread) { this.unselect(); this.show(thread, cx); }
    else if (key === "space" && thread) { if (!this.selected.delete(thread.id)) this.selected.add(thread.id); this.anchor = thread.id; this.changed(cx); }
    else if (key === "right") this.openMenuAtCursor(cx);
    else if (key === "f2") this.renameAtCursor(cx);
    else if (key === "escape") { if (this.selected.size > 0) this.unselect(); else focusArea("composer"); }
    else return;
    cx.stop_propagation();
  }

  // ── Dragging a thread ───────────────────────────────────────────────────────────────────────

  pressed(thread) {
    this.drag = { thread, from: null, moved: false, over: null };
  }

  pointerMoved(event, cx) {
    if (this.sweep && event.pressed_button !== "left") return this.endSweep(false, cx);
    if (this.folderDrag) return this.folderMoved(event, cx);
    const { drag } = this;
    if (!drag) return;
    if (event.pressed_button !== "left") return this.endDrag(cx);
    drag.from ??= event.position;
    if (drag.moved && event.local_position.x > event.bounds.width) this.aim(null);
    if (drag.moved || Math.hypot(event.position.x - drag.from.x, event.position.y - drag.from.y) < DRAG_FROM_PX * zoomOf()) return;
    drag.moved = true;
    carryThread(drag.thread);
    this.changed(cx);
    tellCopies();
  }

  /** The button of a row went down: every row it goes over until the release gets the same change. */
  sweepFrom(thread, change) {
    this.sweep = { change, from: thread.id, ids: [thread.id] };
    tellCopies();
  }

  sweptOver(thread) {
    const { sweep } = this;
    const ids = rowsBetween(this.shownThreads().map(({ id }) => id), sweep.from, thread.id);
    if (ids.join() === sweep.ids.join()) return;
    sweep.ids = ids;
    tellCopies();
  }

  /** A release on the button itself is a click, which the row handles. */
  endSweep(isDone, cx) {
    const { change, ids } = this.sweep;
    this.sweep = null;
    if (isDone && ids.length > 1) markThreads(this.engine, cx, this.engine.shell.threads.filter(({ id }) => ids.includes(id)), change);
    this.changed(cx);
  }

  folderMoved(event, cx) {
    const drag = this.folderDrag;
    if (event.pressed_button !== "left") return this.dropFolder(cx);
    drag.from ??= event.position;
    if (drag.moved || Math.abs(event.position.y - drag.from.y) < DRAG_FROM_PX * zoomOf()) return;
    drag.moved = true;
    cx.notify();
  }

  folderOver(id, event, cx) {
    const drag = this.folderDrag;
    const over = id === drag.id ? null : { id, side: event.local_position.y < event.bounds.height / 2 ? "above" : "below" };
    if (JSON.stringify(over) === JSON.stringify(drag.over)) return;
    drag.over = over;
    cx.notify();
  }

  dropFolder(cx) {
    const { id, moved, over } = this.folderDrag;
    this.folderDrag = null;
    if (!moved) return;
    this.dragJustEnded = true;
    cx.timer.after(60, () => { this.dragJustEnded = false; });
    if (over) projectOrder.keep(placedProject(this.foldersShown(), id, over.id, over.side));
    this.changed(cx);
  }

  foldersShown() { return this.groups.flatMap(({ project }) => project ?? []); }

  moveFolder(id, by) {
    const shown = this.foldersShown();
    const beside = shown[shown.indexOf(id) + by];
    return { disabled: !beside, run: (cx) => { projectOrder.keep(placedProject(shown, id, beside, by < 0 ? "above" : "below")); this.changed(cx); } };
  }

  draggedOver(thread, side) {
    const { drag } = this;
    if (!drag?.moved) return;
    const group = this.groups.find(({ threads }) => threads.includes(thread) || threads.some(({ id }) => id === thread.id))?.id;
    this.aim(thread.id === drag.thread.id || changeForGroup(drag.thread, group) === null ? null : { group, id: thread.id, side: canReorder(group) ? side : null });
  }

  aim(over) {
    if (JSON.stringify(over) === JSON.stringify(this.drag.over)) return;
    this.drag.over = over;
    tellCopies();
  }

  drop(cx) {
    if (this.sweep) return this.endSweep(true, cx);
    if (this.folderDrag) return this.dropFolder(cx);
    const { drag } = this;
    if (drag?.moved && drag.over) this.moveThread(drag.thread, drag.over, cx);
    this.endDrag(cx);
  }

  endDrag(cx) {
    if (!this.drag) return;
    const { moved } = this.drag;
    this.drag = null;
    if (!moved) return;
    // The conversation, which may take it, hears of the same release.
    cx.timer.after(60, () => { carryThread(null); tellCopies(); });
    // The release is also a click on the row under the pointer.
    this.dragJustEnded = true;
    cx.timer.after(60, () => { this.dragJustEnded = false; });
    this.changed(cx);
  }

  /** Puts `thread` beside another one of `group`, or anywhere in it when the group keeps its own order. */
  moveThread(thread, { group, id, side }, cx) {
    const now = Date.now();
    if (canReorder(group)) {
      const others = (this.groups.find((one) => one.id === group)?.threads ?? []).filter((one) => one.id !== thread.id);
      const beside = others.findIndex((one) => one.id === id);
      const index = beside < 0 ? 0 : beside + (side === "below" ? 1 : 0);
      const known = new Set(this.engine.shell.threads.map((one) => one.id));
      this.moves = Object.fromEntries(Object.entries({ ...this.moves, [thread.id]: { group, rank: rankBetween(others, index, group, this.moves, now), at: now } }).filter(([moved]) => known.has(moved)));
      localStorage.setItem(MOVES_KEY, JSON.stringify(this.moves));
    }
    const change = changeForGroup(thread, group);
    const alreadyThere = this.groups.find((one) => one.id === group)?.threads.some((one) => one.id === thread.id);
    if (!alreadyThere) markThreads(this.engine, cx, [thread], change);
  }

  // ── The rows ────────────────────────────────────────────────────────────────────────────────

  /**
   * Works out the groups and refreshes the rows whose thread, place or minute changed. Done when something
   * moved, never in render: Herdr cuts a render short when it takes too long.
   */
  arrange(cx) {
    const { shell } = this.engine;
    if (!shell) return;
    const now = Date.now();
    this.groups = sidebarGroups(shell, { chosen: this.chosenProjects, query: this.query, now, moves: this.moves, foundInside: this.foundInside, grouping: this.query === "" ? this.grouping : "state", accounts: shownAccounts.read(), sideChats: sideChats(), projectOrder: projectOrder.read(), workingApart: preference("workingSection"), byName: preference("projectOrder") === "name" });
    for (const id of wokenEarly(this.before ?? new Map(), shell.threads, now)) woken.add(id);
    this.before = new Map(shell.threads.map((thread) => [thread.id, thread]));
    const details = [...rowDetails.read(), ...(preference("threadPlaceShown") ? ["branch"] : [])].join(" ");
    const open = details.includes("terminals") ? this.openTerminals(now) : [];
    const place = shownPage() === THREADS ? currentPlace() : { kind: "none" };
    this.drafts = newThreadDrafts(shell.projects).filter(({ project }) => (this.chosenProjects.length === 0 || this.chosenProjects.includes(project.id)) && !(place.kind === "new" && (place.project ?? project.id) === project.id));
    const drafts = listDrafts();
    const names = new Map(shell.projects.map((one) => [one.id, one.name]));
    const minute = Math.floor(now / AGE_REFRESH_MS);
    const active = place.kind === "thread" ? place.id : null;
    const { drag } = this;
    const shown = new Set();
    for (const group of this.groups) {
      for (const thread of this.visibleOf(group)) {
        shown.add(thread.id);
        this.refreshRow({
          thread, projectName: names.get(thread.project) ?? "Sans projet", isUnderItsProject: group.project !== undefined, card: group.card, active: thread.id === active, minute,
          selected: this.selected.has(thread.id) || this.sweep?.ids.includes(thread.id) === true, cursor: thread.id === this.cursor,
          keyMenu: this.onCursor?.id === thread.id ? this.onCursor.menu : null, keyField: this.onCursor?.id === thread.id ? this.onCursor.field : null,
          details, terminals: terminalsOf(thread, open), isWoken: woken.has(thread.id), hasDraft: thread.id !== active && thread.id in drafts,
          drop: drag?.over?.id === thread.id ? drag.over.side : null,
          dragging: this.sweep ? "sweep" : !drag?.moved ? null : drag.thread.id === thread.id ? "me" : "other",
        }, cx);
      }
    }
    for (const [id, { view }] of this.rows) {
      if (shown.has(id)) continue;
      view.release();
      this.rows.delete(id);
    }
    setListedThreads([...shown]);
  }

  openTerminals(now) {
    if (now - this.terminals.readAt > TERMINALS_READ_MS) this.terminals = { list: terminals().map(({ address, cwd, state, labels }) => ({ address, cwd, state, labels })), readAt: now };
    return this.terminals.list;
  }

  readUpdate(cx) {
    const { ready, available } = updates().app;
    this.update = { ready, available };
    cx.notify();
  }

  refreshRow(facts, cx) {
    const known = this.rows.get(facts.thread.id);
    if (known && sameThreadRow(known.facts.thread, facts.thread) && ROW_FACTS.every((key) => known.facts[key] === facts[key])) return;
    const props = { ...facts, engine: this.engine, list: this };
    if (known) known.view.set_props(props);
    this.rows.set(facts.thread.id, { facts, view: known?.view ?? cx.new(ThreadRow, props) });
  }

  limitOf(id) { return this.limits[id] ?? (id.startsWith("project:") ? FOLDER_PAGE : PAGE); }
  isFolded(group) { return group.folds && this.query === "" && this.folded.has(group.id); }
  /** The rows of a section: threads, and the headings of the groups they belong to. */
  entriesOf(group) {
    if (this.isFolded(group)) return [];
    const threads = group.threads.slice(0, this.limitOf(group.id));
    return (canReorder(group.id) || group.project !== undefined) && this.query === "" ? clustered(threads, this.engine.shell.groups, this.foldedGroups) : threads.map((thread) => ({ thread }));
  }
  visibleOf(group) { return this.entriesOf(group).flatMap(({ thread }) => thread ?? []); }
  shownThreads() { return this.groups.flatMap((group) => this.visibleOf(group)); }

  render() {
    const t = tokens();
    return v_flex().size_full().bg(t.sidebar).text_color(t.sidebarForeground).text_size(TEXT.body).border_r_1().border_color(t.border)
      .on_window_mouse_move((event, cx) => this.pointerMoved(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.drop(cx))
      .child(this.topBar(t))
      .child(v_flex().flex_1().min_h(0).on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .child(this.header(t))
        .children(this.clones.filter(({ id, state }) => state.kind === "running" || (state.kind === "failed" && !this.clonesSeen.has(id))).map((clone) => this.cloneRow(clone, t)))
        .child(this.body(t))
        .when(this.selected.size > 0, (el) => el.child(this.selectionBar(t)))
        .when(undoOffer(Date.now()) !== null, (el) => el.child(this.undoBar(undoOffer(Date.now()), t)))
        .child(this.footer(t)));
  }

  topBar(t) {
    const lights = appWindow()?.platform === "macos" && !appWindow()?.fullscreen;
    const waiting = this.groups.filter(({ id }) => id !== "snoozed").flatMap(({ threads }) => threads).filter(needsMe).length;
    return h_flex().h(TOPBAR_HEIGHT).flex_none().pl(lights ? TRAFFIC_LIGHTS_WIDTH : 10).pr(8).gap(2).items_center()
      .child(iconButton("back", "arrow-left", "Précédent", t, () => travel(-1), { size: 26, disabled: !canStep(-1) }))
      .child(iconButton("forward", "arrow-right", "Suivant", t, () => travel(1), { size: 26, disabled: !canStep(1) }))
      .child(div().flex_1())
      .when(waiting > 0, (el) => el.child(h_flex().id("next-waiting").h(24).px(8).gap(5).items_center().rounded_full().bg(withAlpha(t.warning, 0.14)).text_color(t.warning).text_size(TEXT.note).font_medium().cursor_pointer()
        .tooltip(waiting === 1 ? "Un thread t'attend : l'ouvrir" : `${waiting} threads t'attendent : ouvrir le suivant`).hover((s) => s.bg(withAlpha(t.warning, 0.24)))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click((_event, cx) => { const next = nextNeedingMe(this.engine.shell.threads, shownThread(), Date.now()); if (next) this.show(next, cx); })
        .child(icon("circle-alert", 13)).child(String(waiting))))
      .child(iconButton("hide-sidebar", "panel-left", "Masquer la barre latérale", t, () => toggleNode(SIDEBAR)));
  }

  header(t) {
    const projects = this.engine.shell?.projects ?? [];
    const chosen = projects.filter((one) => this.chosenProjects.includes(one.id));
    const close = (cx) => { this.projectMenu = false; cx.notify(); };
    const show = (ids) => (cx) => { this.chosenProjects = ids; localStorage.setItem(PROJECTS_KEY, JSON.stringify(ids)); this.limits = {}; this.changed(cx); };
    const flip = (id) => show(this.chosenProjects.includes(id) ? this.chosenProjects.filter((one) => one !== id) : [...this.chosenProjects, id]);
    const flipIn = (choice, id) => (cx) => { const kept = choice.read(); choice.keep(kept.includes(id) ? kept.filter((one) => one !== id) : [...kept, id]); this.changed(cx); };
    const accounts = this.engine.shell?.accounts ?? [];
    const items = [
      { title: "Ranger la liste" },
      ...GROUPINGS.map((one) => ({ label: one.label, icon: one.icon, checked: one.id === this.grouping, run: (cx) => this.groupBy(one.id, cx) })),
      this.grouping === "project" && projectOrder.read().length > 0 && { label: "Projets par dernière activité", hint: "Oublie l'ordre choisi en les glissant", icon: "history", run: (cx) => { projectOrder.keep([]); this.changed(cx); } },
      { title: "Montrer sur chaque ligne" },
      { label: "Branche ou worktree", icon: "git-branch", checked: preference("threadPlaceShown"), staysOpen: true, run: (cx) => { choosePreference("threadPlaceShown", !preference("threadPlaceShown")); this.changed(cx); } },
      ...ROW_DETAILS.map((one) => ({ label: one.label, icon: one.icon, checked: rowDetails.read().includes(one.id), staysOpen: true, run: flipIn(rowDetails, one.id) })),
      ...(accounts.length > 1 ? [
        { title: "Comptes montrés" },
        { label: "Tous", icon: "users", checked: shownAccounts.read().length === 0, staysOpen: true, run: (cx) => { shownAccounts.keep([]); this.changed(cx); } },
        ...accounts.map((one) => ({ label: one.name, detail: one.email, icon: "bot", checked: shownAccounts.read().includes(one.configDir), staysOpen: true, run: flipIn(shownAccounts, one.configDir) })),
      ] : []),
      { title: "Projets montrés" },
      { label: "Tous", icon: "layers", checked: chosen.length === 0, run: show([]) },
      ...pickableProjects(projects).map((one) => ({ label: one.name, icon: one.pinned ? "pin" : "folder", checked: this.chosenProjects.includes(one.id), hint: one.folder, staysOpen: true, run: flip(one.id) })),
      "separator",
      { label: "Ajouter un projet…", icon: "folder-plus", run: (cx) => this.addProject(cx) },
    ];
    const scope = h_flex().id("project-scope").size(28).flex_none().items_center().justify_center().rounded(RADIUS.md).cursor_pointer().text_color(t.muted)
      .tooltip(chosen.length > 0 ? `Projets : ${chosen.map(({ name }) => name).join(", ")}` : "Ranger, filtrer et choisir ce que montre la liste").hover((s) => s.bg(t.sidebarHover))
      .on_click((_event, cx) => { this.projectMenu = !this.projectMenu; cx.notify(); })
      .when(chosen.length === 0, (el) => el.child(icon("list-filter", 16, shownAccounts.read().length > 0 ? t.info : null)))
      .when(chosen.length === 1, (el) => el.child(projectTile(chosen[0].name)))
      .when(chosen.length > 1, (el) => el.child(h_flex().size(18).items_center().justify_center().rounded(RADIUS.sm).bg(withAlpha(t.primary, 0.22)).text_color(t.info).text_size(TEXT.small).font_bold().child(String(chosen.length))));
    const past = pastSearches.read();
    const showsPast = this.isSearching === true && this.query === "" && past.length > 0;
    const again = (words) => (cx) => { this.search.set_value(words); this.searchFor(words, cx); };
    const pastMenu = showsPast ? menuSurface("past-searches", t, [{ title: "Recherches récentes" }, ...past.map((words) => ({ label: words, icon: "history", run: again(words) })), "separator", { label: "Les oublier", icon: "trash-2", run: () => pastSearches.keep([]) }], () => {}, { width: 236 }) : null;
    const field = h_flex().h(32).w_full().min_w(0).px(8).gap(8).items_center().rounded(RADIUS.md).text_color(t.muted).hover((s) => s.bg(t.sidebarHover)).key_context(SEARCH_CONTEXT)
      .on_action("benni_search_down", (_event, cx) => { if (this.shownThreads().length > 0) this.takeKeyboard(cx); }).on_action("benni_search_up", () => {})
      .on_action("benni_search_escape", (_event, cx) => { if (this.query === "") return focusArea("composer"); this.search.set_value(""); this.searchFor("", cx); })
      .child(icon("search", 16))
      .child(div().flex_1().min_w(0).text_color(t.sidebarForeground).child(Input.new(this.search)))
      .when(this.query !== "", (el) => el.child(iconButton("clear-search", "x", "Effacer", t, (cx) => { this.search.set_value(""); this.searchFor("", cx); }, { size: 20, glyph: 12 })));
    return h_flex().flex_none().px(8).pb(6).gap(4).items_center()
      .child(div().flex_1().min_w(0).child(popover("past-searches-popover", field, pastMenu, (_cx) => { this.isSearching = false; })))
      .child(popover("project-menu", scope, this.projectMenu ? menuSurface("project-menu-list", t, items, close, { width: 260, tallest: 620 }) : null, close, { corner: "top_right" }))
      .child(iconButton("new-thread", "square-pen", "Nouveau thread (Maj+clic : dans le projet du thread affiché)", t, (_cx, event) => openNewThread(event.modifiers?.shift ? this.projectShown : this.onlyProject)));
  }

  get projectShown() {
    const place = currentPlace();
    return place.kind === "new" ? place.project : this.engine.shell?.threads.find(({ id }) => id === shownThread())?.project ?? null;
  }

  addProject(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Ajouter" });
      if (folder) this.engine.act(cx, "project.add", { folder }, (project) => openNewThread(project.id));
    });
  }

  body(t) {
    if (!this.engine.shell) {
      return v_flex().flex_1().min_h(0).p(10).gap(14)
        .when(this.engine.waitingFor() !== null, (el) => el.child(notice("engine-waiting", this.engine.waitingFor() ?? "", this.engine.problem === null ? "info" : "warning", t)))
        .children([150, 190, 120, 170].map((width) => v_flex().gap(7).child(skeletonLine(80, t)).child(skeletonLine(width, t, 12))));
    }
    const { groups } = this;
    const drafts = this.query === "" ? this.drafts ?? [] : [];
    if (groups.length === 0 && drafts.length === 0) {
      return this.query
        ? emptyState("no-match", "search", "Aucun thread trouvé", "Essaie un autre mot, ou un autre projet.", t)
        : emptyState("no-thread", "message-square-plus", "Aucun thread", "Lance Claude sur un projet pour commencer.", t);
    }
    this.childIds = drafts.map(() => null);
    const list = v_flex().px(8).pb(12).gap(1).children(drafts.map((draft) => this.draftRow(draft, t))).children(groups.flatMap((group) => this.group(group, t)));
    return div().flex_1().min_h(0).flex().flex_col().when(this.engine.problem !== null, (el) => el.child(div().px(8).pb(6).child(notice("engine-problem", this.engine.problem, "warning", t))))
      // Only while the arrows are here: a press on a heading would take the message's keyboard otherwise.
      .when(areaWithKeyboard() === "sidebar", (el) => el.track_focus(this.keyboard).on_key_down((event, cx) => this.keyPressed(event, cx)))
      .child(scrollArea("sidebar-threads", list, { handle: this.scroll }));
  }

  cloneRow({ id, url, folder, state }, t) {
    const isRunning = state.kind === "running";
    const words = isRunning ? `${CLONE_STEPS[state.step]}${state.percent === null ? "" : ` ${state.percent} %`}` : state.problem;
    return h_flex().id(`clone-${id}`).mx(8).mb(4).pl(10).pr(4).py(6).gap(8).flex_none().items_center().rounded(RADIUS.md).border_1().border_color(isRunning ? t.border : withAlpha(t.error, 0.4)).bg(t.card).tooltip(url)
      .child(isRunning ? spinner(14, t.info) : icon("circle-alert", 14, t.error))
      .child(v_flex().flex_1().min_w(0).child(div().truncate().text_size(TEXT.row).child(baseName(folder))).child(div().when(isRunning, (el) => el.truncate()).when(!isRunning, (el) => el.whitespace_normal()).text_size(TEXT.small).text_color(t.muted).child(words)))
      .child(iconButton(`clone-stop-${id}`, "x", isRunning ? "Arrêter le clonage" : "Fermer", t, (cx) => { if (isRunning) this.engine.act(cx, "project.stopClone", { id }); else { this.clonesSeen.add(id); cx.notify(); } }, { size: 22, glyph: 12 }));
  }

  /** A message written for a new thread and never sent. */
  draftRow({ project, text }, t) {
    return h_flex().id(`draft-${project.id}`).h(36).pl(10).pr(6).gap(10).flex_none().items_center().rounded(RADIUS.md).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.sidebarHover)).tooltip(`Brouillon dans ${project.name}`)
      .on_click(() => openNewThread(project.id))
      .child(icon("pencil", 14)).child(div().flex_1().min_w(0).truncate().child(text || "Brouillon avec des fichiers"))
      .child(iconButton(`drop-draft-${project.id}`, "x", "Jeter le brouillon", t, () => dropDraft(project.id), { size: 20, glyph: 12 }));
  }

  group(group, t) {
    const folded = this.isFolded(group);
    const limit = this.limitOf(group.id);
    const entries = this.entriesOf(group).filter((entry) => !entry.thread || this.rows.has(entry.thread.id));
    const rows = entries.map((entry) => (entry.thread ? this.tinted(entry.thread, this.rows.get(entry.thread.id).view) : this.groupHeading(group.id, entry, t)));
    const { drag, folderDrag } = this;
    const isFolder = group.project !== undefined;
    const folderOver = folderDrag?.over?.id === group.project && isFolder ? folderDrag.over.side : null;
    const takesDrop = Boolean(drag?.moved) && changeForGroup(drag.thread, group.id) !== null;
    const isAimed = takesDrop && drag.over?.group === group.id && drag.over.side === null;
    const header = h_flex().id(`group-${group.id}`).relative().h(32).px(10).gap(6).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.note).font_medium().text_color(group.id === "attention" ? t.warning : t.faint)
      .when(group.folds, (el) => el.cursor_pointer().hover((s) => s.text_color(t.sidebarForeground)).on_click((_event, cx) => { if (!this.dragJustEnded) this.fold(group.id, cx); }))
      .when(isFolder, (el) => el.on_mouse_down("left", () => { this.folderDrag = { id: group.project, from: null, moved: false, over: null }; }).on_mouse_down("right", (event, cx) => { cx.stop_propagation(); this.openHeadingMenu(`group-${group.id}`, event, this.folderMenu(group), cx); }))
      .when(isFolder && folderDrag?.moved === true, (el) => el.on_mouse_move((event, cx) => this.folderOver(group.project, event, cx)))
      .when(isFolder && folderDrag?.moved === true && folderDrag.id === group.project, (el) => el.opacity(0.45))
      .when(folderOver !== null, (el) => el.child(dropLine(folderOver, t)))
      .when(takesDrop, (el) => el.on_mouse_move(() => this.aim({ group: group.id, id: null, side: null })))
      .when(isAimed, (el) => el.bg(withAlpha(t.primary, 0.22)))
      .when(group.project !== undefined, (el) => el.child(projectTile(group.title, 15)))
      .child(div().min_w(0).truncate().child(group.title))
      .when(group.folds, (el) => el.child(icon(folded ? "chevron-right" : "chevron-down", 13)))
      .child(div().flex_1())
      .when(group.project !== undefined, (el) => el.child(this.folderMark(group, folded, t)).child(iconButton(`new-in-${group.project}`, "square-pen", `Nouveau thread dans ${group.title}`, t, () => openNewThread(group.project), { size: 22, glyph: 13 })))
      .child(countLabel(group.threads.length, t))
      .children(this.headingMenuOn(`group-${group.id}`, t));
    const more = !folded && group.threads.length > limit
      ? [h_flex().id(`more-${group.id}`).h(32).px(10).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.note).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.sidebarHover))
        .on_click((_event, cx) => { this.limits[group.id] = limit + PAGE; this.changed(cx); }).child(`Afficher ${Math.min(PAGE, group.threads.length - limit)} de plus`)]
      : [];
    this.childIds.push(null, ...entries.map((entry) => entry.thread?.id ?? null), ...more.map(() => null));
    return [header, ...rows, ...more];
  }

  // The menus of the headings. They open at the pointer, inside the heading.

  openHeadingMenu(id, event, menu, cx) {
    this.headingMenu = { id, at: { x: event.local_position.x / zoomOf(), y: event.local_position.y / zoomOf() }, ...menu };
    cx.notify();
  }

  headingMenuOn(id, t) {
    const menu = this.headingMenu;
    return menu?.id === id ? [pointerMenu(`${id}-menu`, menu.at, menu.render(`${id}-menu-list`, t), (cx) => this.closeHeadingMenu(cx))] : [];
  }

  closeHeadingMenu(cx) {
    this.headingMenu = null;
    cx.notify();
  }

  folderMenu({ project: id, title }) {
    const change = (what) => (cx) => this.engine.act(cx, "project.change", { id, ...what });
    const items = () => {
      const project = this.engine.shell.projects.find((one) => one.id === id);
      return [
        { title },
        { label: "Nouveau thread", icon: "square-pen", run: () => openNewThread(id) },
        { label: project?.pinned ? "Désépingler le projet" : "Épingler le projet", icon: project?.pinned ? "pin-off" : "pin", run: change({ pinned: !project?.pinned }) },
        { label: "Monter", icon: "arrow-up", ...this.moveFolder(id, -1) },
        { label: "Descendre", icon: "arrow-down", ...this.moveFolder(id, 1) },
        "separator",
        { label: "Masquer le projet", hint: "Ses threads quittent la liste ; il revient par les réglages", icon: "eye-off", run: change({ hidden: true }) },
      ];
    };
    return { render: (id, t) => menuSurface(id, t, items(), (cx) => this.closeHeadingMenu(cx), { width: 220 }) };
  }

  clusterMenu(heading) {
    const threads = this.engine.shell.threads.filter(({ group, archivedAt }) => group === heading.id && !archivedAt);
    return new ThreadMenu({ engine: this.engine, threads, group: heading, close: (cx) => this.closeHeadingMenu(cx) });
  }

  /** A row of a group stands on the group's color, when that is wanted. */
  tinted(thread, view) {
    const group = preference("groupTint") && this.query === "" ? this.engine.shell.groups.find(({ id }) => id === thread.group) : null;
    return group ? div().w_full().rounded(RADIUS.md).bg(withAlpha(groupColor(group.name), 0.07)).child(view) : view;
  }

  /** What a folded project would hide. */
  folderMark({ threads }, folded, t) {
    const state = folded ? folderState(threads) : null;
    if (state === null) return div();
    const looks = { waiting: ["circle-alert", t.warning], working: [null, t.info], unread: ["circle-check", t.success] };
    const [glyph, color] = looks[state.kind];
    return h_flex().flex_none().gap(3).items_center().text_color(color).child(glyph === null ? spinner(12, color) : icon(glyph, 12, color)).child(String(state.count));
  }

  /** Threads with a goal in common, folded or not wherever the group shows. */
  groupHeading(section, { heading, count, isFolded }, t) {
    const id = `cluster-${section}-${heading.id}`;
    const tint = preference("groupTint") ? groupColor(heading.name) : null;
    return h_flex().id(id).relative().when(tint !== null, (el) => el.bg(withAlpha(tint, 0.13))).h(28).px(10).gap(6).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.note).font_medium().text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.sidebarHover))
      .on_click((_event, cx) => {
        if (!this.foldedGroups.delete(heading.id)) this.foldedGroups.add(heading.id);
        localStorage.setItem(FOLDED_GROUPS_KEY, JSON.stringify([...this.foldedGroups]));
        this.changed(cx);
      })
      .on_mouse_down("right", (event, cx) => { cx.stop_propagation(); const menu = this.clusterMenu(heading); this.openHeadingMenu(id, event, { render: (id, t) => menu.render(id, t) }, cx); })
      .child(icon(iconOfGroup(heading.id), 13, tint)).child(div().flex_1().min_w(0).truncate().child(heading.name)).child(countLabel(count, t)).child(icon(isFolded ? "chevron-right" : "chevron-down", 13))
      .children(this.headingMenuOn(id, t));
  }

  fold(id, cx) {
    if (!this.folded.delete(id)) this.folded.add(id);
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...this.folded]));
    this.changed(cx);
  }

  selectionBar(t) {
    const threads = this.chosen();
    const act = (id, glyph, hint, change) => iconButton(id, glyph, hint, t, (cx) => { markThreads(this.engine, cx, threads, change); this.unselect(); }, { size: 26 });
    const close = (cx) => { this.selectionMenu = null; this.unselect(); cx.notify(); };
    const more = iconButton("selection-more", "ellipsis", "Autres actions", t, (cx) => { this.selectionMenu = new ThreadMenu({ engine: this.engine, threads, close }); cx.notify(); }, { size: 26 });
    return h_flex().h(40).mx(8).mb(6).px(8).gap(2).flex_none().items_center().rounded(RADIUS.lg).bg(t.card).border_1().border_color(t.borderStrong)
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).font_medium().child(threads.length === 1 ? "1 sélectionné" : `${threads.length} sélectionnés`))
      .child(act("selection-settle", "check", "Classer", { settled: true }))
      .child(act("selection-pin", "pin", "Épingler", { pinned: true }))
      .child(act("selection-archive", "archive", "Archiver", { archived: true }))
      .child(popover("selection-menu", more, this.selectionMenu?.render("selection-menu-list", t) ?? null, (cx) => { this.selectionMenu = null; cx.notify(); }, { corner: "bottom_right" }))
      .child(iconButton("selection-clear", "x", "Tout désélectionner", t, () => this.unselect(), { size: 26 }));
  }

  undoBar(offer, t) {
    return h_flex().h(36).mx(8).mb(6).pl(12).pr(5).gap(8).flex_none().items_center().rounded(RADIUS.lg).bg(t.card).border_1().border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.muted).child(offer.text))
      .child(button("undo", "Annuler", "soft", t, (cx) => undoLastAction(this.engine, cx), { height: 24, icon: "undo-2" }));
  }

  footer(t) {
    const chosen = preference("sidebarEntries");
    const pages = inLayout(PAGES).filter(({ id }) => chosen === null || id === "settings" || chosen.includes(id));
    if (pages.length === 0) return div();
    return h_flex().h(44).px(8).gap(4).flex_none().items_center().border_t_1().border_color(t.border)
      .children(pages.map((page) => iconButton(`page-${page.id}`, page.icon, page.label, t, () => openPage(page.id), { on: shownPage() === page.id })))
      .child(div().flex_1()).children(this.updateButton(t));
  }

  /** Herdr has a newer version: downloaded, a press restarts into it; else its settings offer it. */
  updateButton(t) {
    const { ready, available } = this.update;
    if (!ready && !available) return [];
    const [hint, press] = ready ? [`Herdr ${ready} est prêt : redémarrer la fenêtre. Les agents continuent.`, () => run("app.update")] : [`Herdr ${available} est disponible`, () => run("app.settings", { section: "updates" })];
    return [iconButton("herdr-update", "download", hint, t, press, { color: t.info })];
  }
}

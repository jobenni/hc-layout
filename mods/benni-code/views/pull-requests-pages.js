// The frame of the pull request and issue pages: search, filters, saved views, the list, and the detail beside it.
// What differs is given by `kind` (pull-requests.js, issues.js).

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { window as appWindow } from "herdr";
import { button, emptyState, iconButton, notice, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { ago } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT, tokens, zoomOf } from "../ui/tokens.js";
import { SIDEBAR, isShownNode, shownPage, toggleNode } from "./chat-panels.js";
import { SearchMenu, avatar, labelChip, personName, since } from "./pull-requests-parts.js";
import { HOST_NAMES, itemKey, lineAt, repositoryName, sweptRows } from "./pull-requests-model.js";
import { SavedViews, filterCount } from "./pull-requests-saved-views.js";

const ROW_HEIGHT = 58;
const GROUP_HEIGHT = 34;
const ROWS_ASKED = 50;
const ROWS_ASKED_MAX = 100;
const TYPING_PAUSE_MS = 350;
const STALE_MS = 60000;
const STALE_CHECK_MS = 5000;
const DETAIL_MIN = 440;
const LIST_MIN = 340;
const TRAFFIC_LIGHTS_WIDTH = 82;
const ELAPSED_WIDTH = 64;

/**
 * `kind`:
 *   id, title, icon, defaults, searchHint, none
 *   sorts                                   [{ id, label, icon }]
 *   filterMenus(page)                       [{ id, label, icon, value, items() } or { id, label, icon, value, search }]
 *   read(engine, view, { limit, refresh })  { rows, problems, waitingFor, hasMore }
 *   readAside?(engine, view, …)             rows the first answer may have cut, put before its own
 *   groups(rows, view)                      [{ id, title, icon, rows }]
 *   matches(row, words)                     while the forge searches
 *   row(row, t)                             { mark, number, status, meta }
 *   detail(engine, page)                    { show(row, cx), changed(cx), refresh(cx), render(t, width), url }
 *   asked?()                                a row another view wants shown, once
 *   headerActions?(page, t)
 *   sweepActions?(page, rows, t)            what to do with several rows, chosen by dragging with Shift held
 */
export class ForgePage {
  constructor(engine, kind) {
    this.engine = engine;
    this.kind = kind;
    this.views = new SavedViews(localStorage, `${kind.id}.views`, kind.defaults);
    this.rows = [];
    this.answer = null;
    this.asideRows = [];
    this.problem = null;
    this.reading = false;
    this.round = 0;
    this.limit = ROWS_ASKED;
    this.repositories = [];
    this.selected = null;
    this.menu = null;
    this.size = { width: 0, height: 0 };
    this.detailShare = Number(localStorage.getItem(`${kind.id}.share`)) || 0.5;
    this.dragging = false;
    this.forgeRevision = null;
    this.readAt = 0;
    this.dialog = null;
    this.isStarted = false;
    /** Shift held: the lines a drag goes over, { from, to, isOver }, and the rows it chose. */
    this.sweep = null;
    this.chosen = [];
  }

  get view() { return this.views.current; }

  init(cx) {
    this.search = InputState.new({ value: this.view.text, placeholder: this.kind.searchHint });
    this.search.on("change", (_event, cx) => this.typed(cx));
    this.viewName = InputState.new({ placeholder: "Nom de la vue" });
    this.viewName.on("submit", (_event, cx) => this.saveView(cx));
    this.detail = this.kind.detail(this.engine, this);
    this.listScroll = VirtualListScrollHandle.new();
    this.filterMenus = this.kind.filterMenus(this);
    this.engine.follow(cx, () => ["shell", "forge"], (cx) => this.engineMoved(cx));
    cx.timer.every(STALE_CHECK_MS, (cx) => {
      if (!this.isShown || !this.isStarted) return;
      this.moved(cx);
      if (Date.now() - this.readAt > STALE_MS && !this.reading) this.read(cx);
    });
  }

  /** Another view asked for one item here. */
  moved(cx) {
    if (!this.isStarted) return;
    const row = this.kind.asked?.() ?? null;
    if (row !== null) this.select(this.rows.find((one) => one.project === row.project && one.number === row.number) ?? row, cx);
  }

  get isShown() { return shownPage() === this.kind.id && appWindow()?.visible !== false; }

  /** The topic « forge » moved: a slow repository answered, or something was written. */
  engineMoved(cx) {
    if (!this.isStarted) this.start(cx);
    const revision = this.engine.state.topics.forge?.rev ?? null;
    if (revision === this.forgeRevision) return;
    const isFirst = this.forgeRevision === null;
    this.forgeRevision = revision;
    if (this.readAt === 0 || (isFirst && !this.answer?.waitingFor.length)) return;
    this.read(cx);
    this.detail.changed(cx);
  }

  /** Reads the list for the filters shown; only the last call's answer counts. */
  read(cx, { refresh = false } = {}) {
    const round = ++this.round;
    this.reading = true;
    this.readAt = Date.now();
    const { view, limit } = this;
    cx.notify();
    cx.spawn(async (cx) => {
      const asked = { limit, refresh };
      try {
        const answer = await this.kind.read(this.engine, view, asked);
        if (round !== this.round) return;
        this.answer = answer;
        this.problem = null;
        this.compose();
        cx.notify();
        if (this.kind.readAside) {
          const aside = await this.kind.readAside(this.engine, view, asked);
          if (round !== this.round) return;
          this.asideRows = aside;
          this.compose();
        }
      } catch (error) {
        if (round !== this.round) return;
        this.problem = error.message;
      }
      this.reading = false;
      cx.notify();
    });
  }

  compose() {
    const known = new Set(this.asideRows.map(itemKey));
    this.rows = [...this.asideRows, ...(this.answer?.rows ?? []).filter((row) => !known.has(itemKey(row)))];
  }

  /** From the first answer of the engine's poll. */
  start(cx) {
    this.isStarted = true;
    this.readRepositories(cx);
    this.read(cx);
    this.moved(cx);
  }

  readRepositories(cx) {
    cx.spawn(async (cx) => {
      try {
        this.repositories = (await this.engine.rpc("forge.repositories")).repositories;
        cx.notify();
      } catch {
        this.repositories = [];
      }
    });
  }

  change(cx, part) {
    this.views.change(part);
    this.reload(cx);
  }

  reload(cx) {
    this.limit = ROWS_ASKED;
    this.asideRows = [];
    this.answer = null;
    this.rows = [];
    this.problem = null;
    this.read(cx);
  }

  typed(cx) {
    const text = this.search.value();
    if (text === this.view.text) return;
    this.views.change({ text });
    cx.notify();
    cx.timer.after(TYPING_PAUSE_MS, (cx) => {
      if (text !== this.search.value()) return;
      this.limit = ROWS_ASKED;
      this.asideRows = [];
      this.read(cx);
    });
  }

  applyView(cx, apply) {
    apply();
    this.search.set_value(this.view.text);
    this.reload(cx);
  }

  saveView(cx) {
    this.views.save(this.viewName.value());
    this.viewName.set_value("");
    this.menu = null;
    cx.notify();
  }

  select(row, cx) {
    this.selected = row === null ? null : itemKey(row);
    this.detail.show(row, cx);
    cx.notify();
  }

  open(menu, cx) {
    this.menu = this.menu === menu ? null : menu;
    cx.notify();
  }

  command(name, cx) {
    if (name === "refresh" && this.isShown) this.refreshAll(cx);
  }

  refreshAll(cx) {
    this.read(cx, { refresh: true });
    this.detail.refresh(cx);
  }

  resized(size, cx) {
    const zoom = zoomOf();
    this.size = { width: size.width / zoom, height: size.height / zoom };
    cx.notify();
  }

  // ── Drawing ──

  render() {
    const t = tokens();
    const { width } = this.size;
    const beside = width >= LIST_MIN + DETAIL_MIN;
    const detailWidth = beside ? Math.round(Math.max(DETAIL_MIN, Math.min(width - LIST_MIN, width * this.detailShare))) : width;
    const showsList = beside || this.selected === null;
    return h_flex().id(this.kind.id).size_full().relative().items_stretch().bg(t.background).text_color(t.foreground).text_size(TEXT.body)
      .on_size_change((size, cx) => this.resized(size, cx))
      .when(this.dragging, (el) => el.cursor_col_resize()
        .on_window_mouse_move((event, cx) => this.dragged(event, cx))
        .on_window_mouse_up("left", (_event, cx) => { this.dragging = false; localStorage.setItem(`${this.kind.id}.share`, String(this.detailShare)); cx.notify(); }))
      .when(showsList, (el) => el.child(this.column(t, this.selected !== null && beside ? width - detailWidth : width)))
      .when(this.selected !== null, (el) => el
        .when(beside, (row) => row.child(this.divider(t)))
        .child(div().id(`${this.kind.id}-detail`).relative().h_full().w(detailWidth).flex_none().on_mouse_down("left", (_event, cx) => cx.stop_propagation()).child(this.detail.render(t, detailWidth))))
      .when(this.dialog !== null, (el) => el.child(this.dialog.render(t)));
  }

  divider(t) {
    return div().relative().w(1).h_full().flex_none().bg(t.border)
      .child(div().id(`${this.kind.id}-divider`).absolute().top(0).bottom(0).left(-3).w(7).cursor_col_resize().hover((s) => s.bg(withAlpha(t.primary, 0.35)))
        .on_mouse_down("left", (_event, cx) => { cx.stop_propagation(); this.dragging = true; cx.notify(); }));
  }

  dragged(event, cx) {
    if (event.pressed_button !== "left") { this.dragging = false; return cx.notify(); }
    const x = event.local_position.x / zoomOf();
    this.detailShare = Math.max(0.2, Math.min(0.8, 1 - x / this.size.width));
    cx.notify();
  }

  column(t, width) {
    const groups = this.shownGroups();
    return v_flex().h_full().flex_1().min_w(0)
      .child(this.header(t))
      .child(v_flex().id(`${this.kind.id}-list-body`).flex_1().min_h(0).w_full().items_center().on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .child(v_flex().size_full().max_w(1040).px(width < 520 ? 10 : 20).pt(14).gap(10)
          .child(this.toolbar(t, width))
          .child(this.notices(t))
          .child(this.list(groups, t, width))));
  }

  header(t) {
    const besideLights = !isShownNode(SIDEBAR) && appWindow()?.platform === "macos" && !appWindow()?.fullscreen;
    return h_flex().h(TOPBAR_HEIGHT).w_full().flex_none().pl(besideLights ? TRAFFIC_LIGHTS_WIDTH : 20).pr(12).gap(8).items_center().border_b_1().border_color(t.border)
      .when(!isShownNode(SIDEBAR), (el) => el.child(iconButton("show-sidebar", "panel-left", "Afficher la barre latérale", t, () => toggleNode(SIDEBAR))))
      .child(div().font_medium().child(this.kind.title))
      .when(this.rows.length > 0, (el) => el.child(div().text_size(TEXT.note).text_color(t.faint).child(`${this.rows.length}${this.answer?.hasMore ? "+" : ""}`)))
      .child(div().flex_1())
      .when(Boolean(this.kind.headerActions), (el) => el.child(this.kind.headerActions(this, t)));
  }

  toolbar(t, width) {
    const narrow = width < 640;
    const count = filterCount(this.view, this.kind.defaults);
    const sort = this.kind.sorts.find((one) => one.id === this.view.sort) ?? this.kind.sorts[0];
    const close = (cx) => { this.menu = null; cx.notify(); };
    const hosts = [...new Set(this.repositories.map(({ host }) => host))];
    const anchored = (id, trigger, content, corner = "top_right") => popover(`${this.kind.id}-${id}-menu`, trigger, this.menu === id ? content() : null, close, { corner });
    const opener = (id, glyph, text, hint) => button(`${this.kind.id}-${id}`, narrow ? "" : text, "outline", t, (cx) => this.open(id, cx), { icon: glyph, hint, height: 32 });
    return h_flex().w_full().flex_none().gap(6).items_center()
      .child(h_flex().id(`${this.kind.id}-search`).flex_1().min_w(80).h(32).px(10).gap(8).items_center().rounded(RADIUS.lg).border_1().border_color(t.input).bg(t.card).text_size(TEXT.row).cursor_text().on_click(() => this.search.focus())
        .child(icon("search", 14, t.muted)).child(div().flex_1().min_w(0).child(Input.new(this.search)))
        .when(this.view.text !== "", (el) => el.child(iconButton(`${this.kind.id}-search-clear`, "x", "Effacer la recherche", t, (cx) => { this.search.set_value(""); this.typed(cx); }, { size: 20, glyph: 12 }))))
      .child(anchored("sort", opener("sort", sort.icon, sort.label, `Tri : ${sort.label}`), () => menuSurface(`${this.kind.id}-sorts`, t, this.kind.sorts.map((one) => ({ label: one.label, icon: one.icon, checked: one.id === sort.id, run: (cx) => this.changeSort(one.id, cx) })), close, { width: 220 })))
      .child(anchored("filters", opener("filters", "list-filter", count > 0 ? `Filtres (${count})` : "Filtres", "Filtrer la liste"), () => this.filtersMenu(t, count, close)))
      .child(anchored("views", opener("views", "star", this.views.shown ?? "Vues", "Vues enregistrées"), () => this.viewsMenu(t, close)))
      .when(hosts.length > 1, (el) => el.child(anchored("hosts", opener("hosts", "plug", HOST_NAMES[this.view.host] ?? "Tous", "Hébergeur"), () => menuSurface(`${this.kind.id}-host-list`, t, [null, ...hosts].map((host) => ({ label: HOST_NAMES[host] ?? "Tous les hébergeurs", checked: this.view.host === host, run: (cx) => { this.views.change({ host }); cx.notify(); } })), close, { width: 200 }))))
      .child(this.reading ? h_flex().size(32).flex_none().items_center().justify_center().child(spinner(15, t.muted)) : iconButton(`${this.kind.id}-refresh`, "refresh-cw", this.refreshHint(), t, (cx) => this.refreshAll(cx), { size: 32, glyph: 15 }));
  }

  refreshHint() {
    return this.answer?.readAt ? `Actualiser (liste lue ${since(this.answer.readAt, Date.now())})` : "Actualiser";
  }

  changeSort(sort, cx) {
    this.views.change({ sort });
    if (this.kind.sortsOnHost) this.reload(cx);
    cx.notify();
  }

  /** The filters, then, once one is picked, its choices in the same place. */
  filtersMenu(t, count, close) {
    const chosen = this.filterMenus.find((one) => one.id === this.openFilter);
    const back = { label: chosen?.label, icon: "chevron-left", staysOpen: true, run: (cx) => { this.openFilter = null; cx.notify(); } };
    const shut = (cx) => { this.openFilter = null; close(cx); };
    if (chosen?.search) {
      return v_flex().gap(4).child(menuSurface(`${this.kind.id}-filter-back`, t, [back], () => {}, { width: 280 })).child(chosen.search.content(`${this.kind.id}-filter-${chosen.id}`, t, { onClose: shut }));
    }
    if (chosen) return menuSurface(`${this.kind.id}-filter-choices`, t, [back, "separator", ...chosen.items()], shut, { width: 260 });
    return menuSurface(`${this.kind.id}-filter-list`, t, [
      ...this.filterMenus.map((one) => ({ label: one.label, icon: one.icon, value: one.value(), staysOpen: true, run: (cx) => { this.openFilter = one.id; if (one.search) one.search.open(cx); cx.notify(); } })),
      "separator",
      { label: "Retirer les filtres", icon: "rotate-ccw", disabled: count === 0, run: (cx) => this.applyView(cx, () => this.views.reset()) },
    ], shut, { width: 280 });
  }

  viewsMenu(t, close) {
    const { shown, list } = this.views;
    const managed = this.managedView && list.some((one) => one.name === this.managedView) ? this.managedView : null;
    const items = managed ? [
      { label: managed, icon: "chevron-left", staysOpen: true, run: (cx) => { this.managedView = null; cx.notify(); } }, "separator",
      { label: "Mettre à jour avec les filtres affichés", icon: "refresh-cw", run: (cx) => { this.views.save(managed); this.managedView = null; cx.notify(); } },
      { label: "Renommer avec le nom écrit dessous", icon: "pencil", disabled: this.viewName.value().trim() === "", run: (cx) => { this.views.rename(managed, this.viewName.value()); this.viewName.set_value(""); this.managedView = null; cx.notify(); } },
      { label: "Supprimer", icon: "trash-2", danger: true, run: (cx) => { this.views.remove(managed); this.managedView = null; cx.notify(); } },
    ] : [
      { title: "Vues enregistrées" },
      ...list.map(({ name }) => ({ label: name, icon: "star", checked: name === shown, run: (cx) => this.applyView(cx, () => this.views.open(name)) })),
      ...(list.length === 0 ? [{ label: "Aucune pour l'instant", disabled: true, run: () => {} }] : []),
      ...(list.length > 0 ? ["separator", ...list.map(({ name }) => ({ label: `Gérer « ${name} »`, icon: "settings", staysOpen: true, run: (cx) => { this.managedView = name; cx.notify(); } }))] : []),
    ];
    return v_flex().w(290).gap(4)
      .child(menuSurface(`${this.kind.id}-view-list`, t, items, close, { width: 290 }))
      .child(h_flex().p(6).gap(6).items_center().rounded(RADIUS.xl).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg()
        .child(div().flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(RADIUS.md).border_1().border_color(t.input).text_size(TEXT.row).child(div().w_full().child(Input.new(this.viewName))))
        .child(button(`${this.kind.id}-view-save`, "Enregistrer", "primary", t, (cx) => this.saveView(cx))));
  }

  /** What could not be read, what is still coming. */
  notices(t) {
    const problems = this.answer?.problems ?? [];
    const waiting = this.answer?.waitingFor ?? [];
    const messages = [...new Set(problems.map((problem) => problem.message))];
    const lines = [
      ...(this.problem !== null && this.rows.length > 0 ? [notice("page-problem", `${this.problem} Voici la dernière liste lue.`, "warning", t, { action: button("page-retry", "Réessayer", "outline", t, (cx) => this.read(cx, { refresh: true }), { height: 24 }) })] : []),
      ...(this.showsProblems && messages.length > 0 ? messages.map((message, index) => {
        const named = problems.filter((problem) => problem.message === message).map(({ repository }) => repositoryName(repository));
        return notice(`page-problem-${index}`, `${message} (${named.slice(0, 4).join(", ")}${named.length > 4 ? "…" : ""})`, "warning", t);
      }) : []),
    ];
    return v_flex().w_full().flex_none().gap(6)
      .when(waiting.length > 0 || messages.length > 0, (el) => el.child(h_flex().gap(12).px(4).items_center().text_size(TEXT.note).text_color(t.muted)
        .when(waiting.length > 0, (row) => row.child(h_flex().min_w(0).gap(6).items_center().child(spinner(12)).child(div().min_w(0).truncate().child(`Encore en lecture : ${waiting.map(repositoryName).join(", ")}`))))
        .when(messages.length > 0, (row) => row.child(h_flex().id("page-problems").flex_none().gap(5).items_center().cursor_pointer().text_color(t.warning).on_click((_event, cx) => { this.showsProblems = !this.showsProblems; cx.notify(); })
          .child(icon("triangle-alert", 12)).child(`${problems.length} ${problems.length > 1 ? "dépôts non lus" : "dépôt non lu"}`).child(icon(this.showsProblems ? "chevron-up" : "chevron-down", 11))))))
      .children(lines);
  }

  shownGroups() {
    const words = this.view.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const isAnswerToText = this.reading && words.length > 0;
    return this.kind.groups(isAnswerToText ? this.rows.filter((row) => this.kind.matches(row, words)) : this.rows, this.view);
  }

  list(groups, t, width) {
    if (groups.length === 0) return div().flex_1().min_h(0).w_full().child(this.empty(t));
    const lines = groups.flatMap((group) => [...(group.title ? [{ key: `group:${group.id}`, group }] : []), ...group.rows.map((row, index) => ({ key: itemKey(row), row, isFirst: index === 0 }))]);
    if (this.answer?.hasMore) lines.push({ key: "more", more: true });
    const byKey = new Map(lines.map((line) => [line.key, line]));
    const id = `${this.kind.id}-rows`;
    const now = Date.now();
    const heights = lines.map((line) => (line.row ? ROW_HEIGHT : GROUP_HEIGHT));
    const chosen = new Set(this.chosen.map(itemKey));
    return v_flex().flex_1().min_h(0).w_full().child(div().id(`${id}-sweep`).flex_1().min_h(0).w_full().relative()
      .when(Boolean(this.kind.sweepActions), (el) => el.on_mouse_down("left", (event, cx) => this.startSweep(event, lines, heights, cx)).on_mouse_move((event, cx) => this.goOnSweep(event, lines, heights, cx)).on_window_mouse_up("left", () => { if (this.sweep) this.sweep.isOver = true; }))
      .child(v_virtual_list(id, lines.length, heights, (index) => lines[index].key,
        (range) => lines.slice(range.start, range.end).map((line) => (line.row ? this.row(line, t, width, now, chosen) : line.more ? this.moreLine(t) : this.groupLine(line.group, t))))
        .track_scroll(this.listScroll).absolute().inset_0()
        .on_item_click((key, cx) => { if (this.endSweep()) return; const line = byKey.get(key); if (line?.row) this.select(line.row, cx); else if (line?.more) this.readMore(cx); }))
      .child(Scrollbar.vertical(id).absolute().inset_0()))
      .when(this.chosen.length > 0, (el) => el.child(this.chosenBar(t)));
  }

  // ── Several rows at once ──

  lineUnder(event, heights) {
    return lineAt(heights, (event.local_position?.y ?? 0) / zoomOf() + this.listScroll.offset().y);
  }

  startSweep(event, lines, heights, cx) {
    this.sweep = null;
    if (!event.modifiers?.shift) return;
    const from = this.lineUnder(event, heights);
    if (from === null) return;
    this.sweep = { from, isOver: false };
    this.chosen = sweptRows(lines, from, from);
    cx.notify();
  }

  goOnSweep(event, lines, heights, cx) {
    if (!this.sweep || this.sweep.isOver) return;
    if (event.pressed_button !== "left") { this.sweep.isOver = true; return; }
    const to = this.lineUnder(event, heights);
    if (to === null || to === this.sweep.to) return;
    this.sweep.to = to;
    this.chosen = sweptRows(lines, this.sweep.from, to);
    cx.notify();
  }

  /** True when the click ends a sweep: it opens nothing. */
  endSweep() {
    const wasSweeping = this.sweep !== null;
    this.sweep = null;
    return wasSweeping;
  }

  forgetChosen(cx) {
    this.chosen = [];
    this.sweep = null;
    cx.notify();
  }

  chosenBar(t) {
    return h_flex().h(46).w_full().flex_none().px(10).gap(8).items_center().border_t_1().border_color(t.border).text_size(TEXT.row)
      .child(div().flex_1().min_w(0).truncate().child(`${this.chosen.length} ${this.chosen.length > 1 ? "choisies" : "choisie"} : ${this.chosen.map(({ number }) => `#${number}`).join(", ")}`))
      .children(this.kind.sweepActions(this, this.chosen, t)).child(button("chosen-forget", "Annuler", "ghost", t, (cx) => this.forgetChosen(cx)));
  }

  groupLine(group, t) {
    return h_flex().h(GROUP_HEIGHT).w_full().px(10).pt(8).gap(8).items_center().text_size(TEXT.note).font_medium().text_color(t.muted)
      .child(icon(group.icon, 13)).child(group.title).child(div().text_color(t.faint).child(String(group.rows.length))).child(div().flex_1().h(1).bg(t.borderSoft));
  }

  moreLine(t) {
    const canAsk = this.limit < ROWS_ASKED_MAX;
    return h_flex().h(GROUP_HEIGHT).w_full().justify_center().items_center().gap(6).text_size(TEXT.note).text_color(t.muted).when(canAsk && !this.reading, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)))
      .child(this.reading ? "Lecture…" : canAsk ? "Afficher la suite" : "Précise la recherche pour en voir d'autres");
  }

  readMore(cx) {
    if (this.reading || this.limit >= ROWS_ASKED_MAX) return;
    this.limit = ROWS_ASKED_MAX;
    this.read(cx);
  }

  row({ row, isFirst }, t, width, now, chosen) {
    const { mark, number, status, meta } = this.kind.row(row, t);
    const isSelected = itemKey(row) === this.selected;
    const isChosen = chosen.has(itemKey(row));
    const roomy = width >= 620;
    return div().h(ROW_HEIGHT).w_full().py(1).when(!isFirst, (el) => el.border_t_1().border_color(t.borderSoft))
      .child(h_flex().size_full().px(10).gap(10).items_start().pt(8).rounded(RADIUS.md).cursor_pointer().when(isChosen, (el) => el.bg(withAlpha(t.primary, 0.18))).when(isSelected, (el) => el.bg(t.pressed)).when(!isSelected, (el) => el.hover((s) => s.bg(t.accent)))
        .child(div().pt(3).child(mark))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(h_flex().w_full().gap(8).items_center().text_size(TEXT.body)
            .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(number))
            .child(div().flex_1().min_w(0).truncate().font_medium().child(row.title))
            .children(status))
          .child(h_flex().w_full().gap(8).items_center().text_size(TEXT.note).text_color(t.muted)
            .child(h_flex().min_w(0).max_w(180).gap(5).items_center().child(avatar(row.author, t, 14)).child(div().min_w(0).truncate().child(personName(row.author))))
            .child(div().flex_none().max_w(200).truncate().child(repositoryName(row.repository)))
            .when(roomy, (el) => el.children(row.labels.slice(0, 3).map((label) => labelChip(label, t))))
            .when(roomy && row.labels.length > 3, (el) => el.child(`+${row.labels.length - 3}`))
            .child(div().flex_1())
            .children(meta)
            .child(div().w(ELAPSED_WIDTH).flex_none().text_right().text_color(t.faint).child(ago(row.updatedAt, now))))));
  }

  empty(t) {
    if (this.problem !== null) return emptyState("page-error", "circle-alert", "Cette liste ne se lit pas", this.problem, t, { action: button("page-retry", "Réessayer", "outline", t, (cx) => this.read(cx, { refresh: true })) });
    if (this.answer === null || this.reading) {
      return v_flex().w_full().pt(8).gap(22).children([420, 300, 480, 360, 260, 440, 330].map((size) => v_flex().px(10).gap(9).child(skeletonLine(size, t, 11)).child(skeletonLine(size * 0.55, t, 8))));
    }
    const isFiltered = filterCount(this.view, this.kind.defaults) > 0 || this.view.text !== "";
    return emptyState("page-empty", this.kind.icon, this.kind.none, isFiltered ? "Aucune ne correspond à ces filtres." : "Rien n'est ouvert dans tes projets.", t,
      { action: isFiltered ? button("page-reset", "Retirer les filtres", "outline", t, (cx) => this.applyView(cx, () => this.views.reset())) : null });
  }

  // ── Filter menus both pages have ──

  choiceMenu(id, label, glyph, choices) {
    return { id, label, icon: glyph, value: () => choices.find((one) => one.id === this.view[id])?.label ?? "", items: () => choices.map((one) => ({ label: one.label, icon: one.icon, checked: one.id === this.view[id], run: (cx) => this.change(cx, { [id]: one.id }) })) };
  }

  projectMenu() {
    const names = () => new Map((this.engine.shell?.projects ?? []).map((project) => [project.id, project.name]));
    const search = new SearchMenu({ placeholder: "Chercher un projet", items: (query) => [
      ...(query === "" ? [{ label: "Tous les projets", icon: "layers", checked: this.view.project === null, run: (cx) => this.change(cx, { project: null }) }] : []),
      ...this.repositories.flatMap(({ projects, repository }) => projects.map((id) => ({ id, name: names().get(id) ?? repositoryName(repository), repository })))
        .filter(({ name, repository }) => `${name} ${repository}`.toLowerCase().includes(query)).sort((one, other) => one.name.localeCompare(other.name))
        .map(({ id, name, repository }) => ({ label: name, detail: repository, icon: "folder-git-2", checked: this.view.project === id, run: (cx) => this.change(cx, { project: id }) })),
    ] });
    return { id: "project", label: "Projet", icon: "folder-git-2", value: () => (this.view.project ? names().get(this.view.project) ?? "Un projet" : "Tous"), search };
  }

  /** People among the rows shown, and those the project's forge finds once one project is chosen. */
  personMenu(id, label, peopleOf) {
    this.found = { people: [], labels: [] };
    const search = new SearchMenu({ placeholder: "Chercher une personne", asked: (query, cx) => this.askCandidates(query, cx), items: (query) => {
      const people = new Map([...this.rows.flatMap(peopleOf), ...this.found.people].filter(Boolean).map((person) => [person.id, person]));
      return [
        ...(query === "" ? [{ label: "Tout le monde", icon: "users", checked: this.view[id] === null, run: (cx) => this.change(cx, { [id]: null }) }] : []),
        ...[...people.values()].filter((person) => `${person.name} ${person.login}`.toLowerCase().includes(query)).sort((one, other) => personName(one).localeCompare(personName(other))).slice(0, 40)
          .map((person) => ({ label: personName(person), detail: person.login !== personName(person) ? person.login : null, checked: this.view[id]?.id === person.id, run: (cx) => this.change(cx, { [id]: { id: person.id, name: personName(person) } }) })),
      ];
    } });
    return { id, label, icon: "users", value: () => this.view[id]?.name ?? "Tout le monde", search };
  }

  labelMenu() {
    const search = new SearchMenu({ placeholder: "Chercher une étiquette", asked: (query, cx) => this.askCandidates(query, cx), items: (query) => {
      const names = [...new Set([...this.view.labels, ...this.rows.flatMap((row) => row.labels.map(({ name }) => name)), ...this.found.labels.map(({ name }) => name)])];
      return names.filter((name) => name.toLowerCase().includes(query)).slice(0, 60).map((name) => {
        const on = this.view.labels.includes(name);
        return { label: name, icon: "tag", checked: on, staysOpen: true, run: (cx) => this.change(cx, { labels: on ? this.view.labels.filter((one) => one !== name) : [...this.view.labels, name] }) };
      });
    } });
    return { id: "labels", label: "Étiquettes", icon: "tag", value: () => (this.view.labels.length ? this.view.labels.join(", ") : "Toutes"), search };
  }

  askCandidates(text, cx) {
    const { project } = this.view;
    if (!project) return;
    cx.spawn(async (cx) => {
      try {
        this.found = await this.engine.rpc("forge.candidates", { project, ...(text ? { text } : {}) });
        cx.notify();
      } catch {
        this.found = { people: [], labels: [] };
      }
    });
  }
}

// The terminals of the thread's folder, live in the panel: this view is their tab bar, and the layout holds the real
// terminals under it (terminals-model.js). Those of other programs are only offered in a peek: showing one here
// would change its size where it is really used.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, notify, run, terminalRows, terminals } from "herdr";
import { button, emptyState, iconButton, label, notice, row } from "../ui/controls.js";
import { ago, plural } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT, tokens } from "../ui/tokens.js";
import { outputInComposer } from "./diff-quotes.js";
import { ThreadPanel, isPanelViewShown, panelFrame, setLayout, toolButton, toolbar } from "./diff-tabs.js";
import { EMPTY_GROUP, NODE, TERMINALS_MAX, findNode, groupIn, isBusy, isSameGroup, layoutWith, leftBehind, presentGroup, selectedText, shellCommand, withTerminal } from "./terminals-model.js";
import { preference } from "./settings-preferences.js";

const TOOLBAR_HEIGHT = 40;
const HEAD_HEIGHT = TOPBAR_HEIGHT + TOOLBAR_HEIGHT;
const CHECK_MS = 600;
const ROWS_AT_ONCE = 128;
const SELECTION_ROWS_MAX = 2000;
const GROUP_KEY = "terminals:";
/** Address → { thread, startedAt }: from which thread each terminal was started. */
const ORIGINS_KEY = "terminals.origins";
const originsKept = () => JSON.parse(localStorage.getItem(ORIGINS_KEY) ?? "{}");

/** The terminal to give the keyboard once the layout holds it. Kept here: placing one may start this view over. */
let awaitingFocus = null;

export class TerminalsScreen extends ThreadPanel {
  constructor(engine) {
    super(engine);
    this.group = EMPTY_GROUP;
    this.scripts = [];
    this.menu = null;
    this.problem = null;
    this.isPlacing = false;
    /** Those being ended: already out of the view, not yet gone. */
    this.ending = new Set();
    /** Threads settled whose terminals were looked at since. */
    this.tidied = new Set();
  }

  started(cx) {
    cx.timer.every(CHECK_MS, (cx) => { this.fitLayout(cx); this.giveFocus(); });
  }

  extraTopics() {
    return this.folder ? [`terminals:${this.folder}`] : [];
  }

  get all() { return this.engine.topic(`terminals:${this.folder}`)?.terminals ?? null; }
  get own() { return (this.all ?? []).filter(({ startedHere, address }) => startedHere && !this.ending.has(address)); }
  get others() { return (this.all ?? []).filter(({ startedHere, state }) => !startedHere && state.kind === "running"); }

  folderChanged(cx) {
    this.menu = null;
    this.known = "";
    this.group = this.folder === null ? EMPTY_GROUP : JSON.parse(localStorage.getItem(GROUP_KEY + this.folder) ?? "null") ?? EMPTY_GROUP;
    this.scripts = [];
    this.readScripts(cx);
  }

  updated(cx) {
    this.tidy(cx);
    if (this.all === null) return;
    for (const address of this.ending) if (!this.all.some((terminal) => terminal.address === address)) this.ending.delete(address);
    this.group = presentGroup(this.group, this.own);
    const known = this.own.map(({ address, state }) => `${address} ${state.kind}`).join();
    if (known === this.known) return;
    this.known = known;
    this.readScripts(cx);
  }

  /** Ends the idle terminals of the threads settled since the last look. */
  tidy(cx) {
    if (!preference("endWithThread")) return;
    const origins = originsKept();
    const threads = new Set(Object.values(origins).map(({ thread }) => thread));
    for (const thread of this.engine.shell?.threads ?? []) {
      if (!thread.settledAt) { this.tidied.delete(thread.id); continue; }
      if (!threads.has(thread.id) || this.tidied.has(thread.id)) continue;
      this.tidied.add(thread.id);
      cx.spawn(async () => {
        const { terminals } = await this.engine.rpc("machine.terminals", { folder: thread.folder }).catch(() => ({ terminals: [] }));
        for (const { address } of leftBehind(origins, thread.id, terminals)) {
          this.ending.add(address);
          await this.engine.rpc("machine.endTerminal", { address }).then(() => this.forgetOrigin(address), () => this.ending.delete(address));
        }
      });
    }
  }

  noteOrigin({ address, startedAt }) {
    if (this.threadId) localStorage.setItem(ORIGINS_KEY, JSON.stringify({ ...originsKept(), [address]: { thread: this.threadId, startedAt } }));
  }

  forgetOrigin(address) {
    const { [address]: _gone, ...left } = originsKept();
    localStorage.setItem(ORIGINS_KEY, JSON.stringify(left));
  }

  command(name, cx) {
    if (name === "terminal-new") this.start("alone", cx);
    if (name === "terminal-split") this.start("row", cx);
    if (name === "terminal-split-down") this.start("column", cx);
  }

  readScripts(cx) {
    const { folder, project } = this;
    if (folder === null || project === null) return;
    cx.spawn(async (cx) => {
      const { scripts } = await this.engine.rpc("machine.scripts", { project: project.id, folder });
      if (folder === this.folder) this.scripts = scripts;
      cx.notify();
    });
  }

  // ── The layout ──────────────────────────────────────────────────────────────────────────────

  /** Puts the group's terminals under this view when the layout holds others. */
  fitLayout(cx) {
    if (this.isPlacing || !isPanelViewShown("terminals") || (this.folder !== null && this.all === null)) return;
    const now = layout();
    if (!findNode(now, NODE) || isSameGroup(groupIn(now), this.group)) return;
    this.isPlacing = true;
    cx.spawn(async (cx) => {
      try {
        await setLayout(layoutWith(now, this.group, HEAD_HEIGHT));
        this.problem = null;
      } catch (error) {
        this.problem = `Le terminal ne s'affiche pas ici : ${error.message}`;
      }
      this.isPlacing = false;
      cx.notify();
    });
  }

  setGroup(group, cx) {
    this.group = group;
    localStorage.setItem(GROUP_KEY + this.folder, JSON.stringify(group));
    this.fitLayout(cx);
    cx.notify();
  }

  giveFocus() {
    if (awaitingFocus === null || this.isPlacing || !groupIn(layout()).shown.includes(awaitingFocus)) return;
    run("pane.focus", { terminal: awaitingFocus });
    awaitingFocus = null;
  }

  // ── Actions ─────────────────────────────────────────────────────────────────────────────────

  show(address, cx) {
    if (!this.group.shown.includes(address)) this.setGroup({ ...this.group, shown: [address] }, cx);
    awaitingFocus = address;
  }

  /** `beside`: "row" (right) or "column" (below) the ones shown, or "alone". */
  start(beside, cx) {
    this.menu = null;
    this.engine.act(cx, "machine.startTerminal", { folder: this.folder, ...shellCommand(preference("terminalShell")) }, (terminal, cx) => { this.noteOrigin(terminal); this.added(terminal.address, beside, cx); });
  }

  startScript(script, cx) {
    this.engine.act(cx, "machine.startScript", { project: this.project.id, script: script.id, folder: this.folder }, (terminal, cx) => { this.noteOrigin(terminal); this.added(terminal.address, "alone", cx); });
  }

  /** Waits for the list to hold it: until then it would be taken for one that is gone. */
  added(address, beside, cx) {
    cx.spawn(async (cx) => {
      for (let check = 0; check < 20 && !this.own.some((terminal) => terminal.address === address); check += 1) await cx.sleep(250);
      this.setGroup(beside === "alone" ? { ...this.group, shown: [address] } : withTerminal(this.group, address, beside), cx);
      awaitingFocus = address;
    });
  }

  /** Out of the layout first: hc does not remove a terminal that is on screen. */
  end({ address }, cx) {
    this.menu = null;
    this.ending.add(address);
    this.setGroup(presentGroup({ ...this.group, shown: this.group.shown.filter((one) => one !== address) }, this.own), cx);
    cx.spawn(async (cx) => {
      for (let check = 0; check < 20 && groupIn(layout()).shown.includes(address); check += 1) await cx.sleep(150);
      try {
        await this.engine.rpc("machine.endTerminal", { address });
        this.forgetOrigin(address);
      } catch (error) {
        this.ending.delete(address);
        notify({ title: "Le terminal n'est pas fermé", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  askEnd(terminal, cx) {
    if (!isBusy(terminal) || !preference("confirmTerminalEnd")) return this.end(terminal, cx);
    this.menu = `end-${terminal.address}`;
    cx.notify();
  }

  /** What is selected in one of the terminals shown, for the message. */
  quoteSelection() {
    const live = terminals().find(({ address, selection }) => selection && this.group.shown.includes(address));
    if (!live) return notify({ title: "Rien n'est sélectionné", body: "Sélectionne du texte dans le terminal, puis recommence.", level: "info" });
    const { start, end } = live.selection;
    const from = Math.min(start.row, end.row);
    const count = Math.min(SELECTION_ROWS_MAX, Math.max(start.row, end.row) - from + 1);
    const rows = [];
    while (rows.length < count) {
      const read = terminalRows(live.address, from + rows.length, Math.min(ROWS_AT_ONCE, count - rows.length))?.rows ?? [];
      if (read.length === 0) break;
      rows.push(...read);
    }
    outputInComposer(this.nameOf(this.own.find(({ address }) => address === live.address)), selectedText(rows, from, live.selection));
  }

  nameOf(terminal) {
    if (!terminal) return "Terminal";
    const script = this.scripts.find((one) => one.terminal?.address === terminal.address);
    return script?.name ?? terminal.name ?? (terminal.program.replace(/^-/, "") || "Terminal");
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────

  render() {
    const t = tokens();
    const isEmpty = this.group.shown.length === 0;
    return panelFrame("terminals", t, [this.bar(t), ...(isEmpty || this.problem ? [this.startPage(t)] : [])], this.engine);
  }

  bar(t) {
    const close = (cx) => { this.menu = null; cx.notify(); };
    const flip = (name) => (cx) => { this.menu = this.menu === name ? null : name; cx.notify(); };
    const isFull = this.group.shown.length >= TERMINALS_MAX;
    const hasShown = this.group.shown.length > 0;
    return toolbar("terminals-bar", t).h(TOOLBAR_HEIGHT)
      .child(h_flex().id("terminal-tabs").flex_1().min_w(0).gap(3).items_center().overflow_x_scroll().children(this.own.map((terminal) => this.tab(terminal, t, close))))
      .child(iconButton("terminal-add", "plus", "Nouveau terminal", t, (cx) => this.start("alone", cx), { size: 26, glyph: 15, disabled: this.folder === null }))
      .when(hasShown, (el) => el
        .child(toolButton("terminal-right", "columns-2", "Diviser à droite", t, (cx) => this.start("row", cx), { disabled: isFull }))
        .child(toolButton("terminal-below", "rows-2", "Diviser en bas", t, (cx) => this.start("column", cx), { disabled: isFull })))
      .when(this.scripts.length > 0, (el) => el.child(popover("terminal-scripts", iconButton("terminal-scripts-button", "play", "Scripts du projet", t, flip("scripts"), { size: 26, glyph: 13 }),
        this.menu === "scripts" ? menuSurface("terminal-scripts-menu", t, this.scripts.map((script) => ({ label: script.name, detail: script.command, icon: script.terminal?.state.kind === "running" ? "circle-dot" : "play", value: script.terminal?.state.kind === "running" ? "en cours" : "", run: (cx) => this.startScript(script, cx) })), close, { width: 280 }) : null, close, { corner: "top_right" })))
      .child(popover("terminal-more", iconButton("terminal-more-button", "ellipsis", "Autres actions", t, flip("more"), { size: 26, glyph: 14 }),
        this.menu === "more" ? menuSurface("terminal-more-menu", t, this.moreItems(hasShown), close, { width: 290 }) : null, close, { corner: "top_right" }));
  }

  moreItems(hasShown) {
    const [first] = this.group.shown;
    const others = this.others;
    return [
      { label: "Ajouter la sélection au message", icon: "message-square-plus", disabled: !hasShown, run: () => this.quoteSelection() },
      { label: "Voir en grand", icon: "maximize-2", disabled: !hasShown, run: () => run("terminal.peek", { terminal: first }) },
      { label: "Aller à la fin", icon: "arrow-down", disabled: !hasShown, run: () => run("terminal.scroll", { terminal: first, to: "bottom" }) },
      { label: "Tout sélectionner", icon: "list-checks", disabled: !hasShown, run: () => run("terminal.select_all", { terminal: first }) },
      ...(others.length > 0 ? ["separator", { title: "Ouverts ailleurs dans ce dossier" }, ...others.map((terminal) => ({ label: this.nameOf(terminal), detail: terminal.title, icon: "square-terminal", value: terminal.address, run: () => run("terminal.peek", { terminal: terminal.address }) }))] : []),
    ];
  }

  tab(terminal, t, close) {
    const { address, state } = terminal;
    const isShown = this.group.shown.includes(address);
    const ended = state.kind === "ended";
    const failed = ended && state.exitCode !== 0 && state.exitCode !== null;
    const asked = this.menu === `end-${address}`;
    const face = h_flex().id(`terminal-${address}`).h(26).pl(8).pr(3).gap(5).flex_none().max_w(170).items_center().rounded(RADIUS.md).text_size(TEXT.note).cursor_pointer()
      .text_color(isShown ? t.foreground : t.muted).when(isShown, (el) => el.bg(t.accent)).hover((s) => s.bg(t.hover))
      .tooltip(ended ? `Terminé${state.exitCode === null ? "" : ` (code ${state.exitCode})`}` : terminal.title || terminal.folder).on_click((_event, cx) => this.show(address, cx))
      .child(icon(ended ? (failed ? "circle-x" : "circle-check") : "square-terminal", 13, failed ? t.error : null)).child(div().min_w(0).truncate().child(this.nameOf(terminal)))
      .child(iconButton(`end-${address}`, "x", "Fermer ce terminal", t, (cx) => this.askEnd(terminal, cx), { size: 18, glyph: 11 }));
    return popover(`terminal-end-${address}`, face, asked ? menuSurface(`terminal-end-menu-${address}`, t, [
      { title: `${this.nameOf(terminal)} tourne encore` },
      { label: "L'arrêter et fermer", icon: "circle-stop", danger: true, run: (cx) => this.end(terminal, cx) },
      { label: "Le garder", icon: "undo-2", run: () => {} },
    ], close, { width: 220 }) : null, close);
  }

  startPage(t) {
    if (this.problem) return div().p(12).child(notice("terminals-problem", this.problem, "warning", t));
    if (this.folder === null) return emptyState("terminals-none", "square-terminal", "Aucun thread ouvert", "Ouvre un thread pour lancer un terminal dans son dossier.", t);
    if (this.all === null) return h_flex().p(16).gap(8).items_center().text_color(t.muted).child(spinner(14, t.muted)).child("Lecture des terminaux…");
    const now = Date.now();
    const list = (title, rows) => v_flex().w_full().max_w(380).gap(1).child(div().px(10).pb(4).text_size(TEXT.small).font_medium().text_color(t.muted).child(title)).children(rows);
    return v_flex().id("terminals-start").flex_1().min_h(0).w_full().p(24).gap(22).items_center().overflow_y_scroll()
      .child(v_flex().pt(28).gap(10).flex_none().items_center().child(icon("square-terminal", 22, t.muted)).child(div().text_size(TEXT.body).font_medium().child("Aucun terminal ouvert d'ici"))
        .child(button("terminal-first", "Ouvrir un terminal", "primary", t, (cx) => this.start("alone", cx), { icon: "plus" })))
      .when(this.scripts.length > 0, (el) => el.child(list("Scripts du projet", this.scripts.map((script) => row(`start-script-${script.id}`, t, (cx) => this.startScript(script, cx)).child(icon("play", 14, t.muted)).child(label(script.name)).child(div().flex_none().max_w(170).truncate().text_size(TEXT.note).font_normal().text_color(t.faint).child(script.command))))))
      .when(this.others.length > 0, (el) => el.child(list(`${plural(this.others.length, "terminal ouvert ailleurs", "terminaux ouverts ailleurs")} dans ce dossier`, this.others.map((terminal) => row(`other-${terminal.address}`, t, () => run("terminal.peek", { terminal: terminal.address })).tooltip("Ouvrir un aperçu")
        .child(icon("square-terminal", 14, t.muted)).child(label(terminal.title || this.nameOf(terminal))).child(div().flex_none().text_size(TEXT.note).font_normal().text_color(t.faint).child(ago(terminal.startedAt, now)))))));
  }
}

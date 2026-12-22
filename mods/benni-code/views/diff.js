// What changed: the last turn, the working tree, the branch or one commit, as files and lines to read, search and comment.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { exec, notify, window as appWindow } from "herdr";
import { button, emptyState, iconButton, notice, skeletonLine } from "../ui/controls.js";
import { diffStat } from "../ui/diff.js";
import { ago, baseName, clock, plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, pointerMenu, popover } from "../ui/menu.js";
import { loadPicture } from "../ui/pictures.js";
import { RADIUS, TEXT, isDark, monoFont, tokens, zoomOf } from "../ui/tokens.js";
import { attachmentKind } from "./composer-model.js";
import { LineComments } from "./diff-comments.js";
import { isTestPath, matchesFile, parsePatch, repositoriesFound, totalsOf } from "./diff-patch.js";
import { CONTEXT_STEP, FILE_HEIGHT, LINES_FIRST, LINES_MORE, diffRows, findInDiff, firstFolds, lineId, linesBetween, rowAt, rowTops, shownText } from "./diff-rows.js";
import { FILE_BUTTON, PALETTES, columnsIn, diffLook, diffRow, fileTitle, gutterWidth, placeFor } from "./diff-view.js";
import { ThreadPanel, expectedWidth, isPanelViewShown, panelFrame, toolButton, toolbar } from "./diff-tabs.js";
import { inTreeOrder, treeRows } from "./diff-tree.js";
import { turnsWithChanges } from "./diff-turns.js";
import { openFileInPanel } from "./files-request.js";
import { execHome } from "../client.js";

const REREAD_MS = 10000;
const AFTER_CHANGE_MS = 700;
const LIST = "diff-rows";
const TREE = "diff-tree";
const TREE_ROW = 26;
const TREE_WIDTH = 210;
/** The narrowest panel where the tree opens by itself. */
const TREE_FITS = 760;
const TURNS_LISTED = 15;
const COMMITS_LISTED = 100;

const kept = (key, first) => JSON.parse(localStorage.getItem(`diff.${key}`) ?? JSON.stringify(first));
const keep = (key, value) => localStorage.setItem(`diff.${key}`, JSON.stringify(value));

const REPOSITORIES_DEEP = 3;
const PALETTE_LABELS = { standard: "Vert et rouge", colorblind: "Bleu et orange (daltonisme)" };

export class DiffScreen extends ThreadPanel {
  constructor(engine) {
    super(engine);
    this.kind = kept("source", "working");
    this.choices = { layout: kept("layout", "stacked"), wrap: kept("wrap", true), ignoreSpace: kept("ignoreSpace", false), hideTests: kept("hideTests", false), palette: kept("palette", "standard"), foldAll: kept("foldAll", false) };
    this.treeWanted = kept("tree", null);
    this.panelWidth = expectedWidth();
    this.size = { width: 0, height: 0 };
    this.round = 0;
    this.menu = null;
    this.forget();
  }

  /** Back to an empty view: another folder, or another source. */
  forget() {
    this.patch = null;
    this.changes = [];
    this.problem = null;
    this.isLoading = false;
    this.folded = new Set();
    this.limits = new Map();
    this.contexts = new Map();
    this.pictures = new Map();
    this.closedFolders = new Set();
    this.rows = [];
    this.tops = [0];
    this.heights = [];
    this.scrollX = 0;
    this.sticky = null;
    this.pressing = null;
    this.matches = [];
    this.matchAt = 0;
    this.gutter = gutterWidth(99);
    this.columns = Infinity;
  }

  started(cx) {
    this.scroll = VirtualListScrollHandle.new();
    this.treeScroll = VirtualListScrollHandle.new();
    this.comments = new LineComments(() => this.threadId);
    cx.timer.every(REREAD_MS, (cx) => { if (this.isShown() && this.source.kind !== "commit") this.load(cx); });
  }

  isShown() {
    return appWindow()?.visible !== false && isPanelViewShown("diff");
  }

  /** Where git is asked: the repository chosen among those of the folder, else the folder. */
  get gitFolder() { return this.repository ?? this.folder; }

  folderChanged(cx) {
    this.repository = null;
    this.repositories = [];
    this.enterRepository(cx);
    const { folder } = this;
    if (folder === null || execHome().startsWith(folder)) return;
    cx.spawn(async (cx) => {
      const found = await exec("find", [`${folder}/.`, "-maxdepth", String(REPOSITORIES_DEEP), "(", "-name", "node_modules", "-o", "(", "-name", ".?*", "-not", "-name", ".git", ")", ")", "-prune", "-o", "-name", ".git", "-print"]).catch(() => null);
      if (this.folder !== folder || !found) return;
      this.repositories = repositoriesFound(found.stdout, folder);
      cx.notify();
    });
  }

  chooseRepository(path, cx) {
    this.repository = path === this.folder ? null : path;
    this.enterRepository(cx);
    cx.notify();
  }

  enterRepository(cx) {
    this.source = { kind: this.kind };
    this.root = this.gitFolder;
    this.commits = null;
    this.branch = null;
    this.branches = null;
    this.forget();
    const folder = this.gitFolder;
    if (folder === null) return;
    cx.spawn(async () => {
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder }).catch(() => null);
      if (this.gitFolder === folder && top?.code === 0) this.root = top.stdout.trim();
    });
    this.load(cx);
  }

  threadChanged(cx) {
    this.comments.load();
    if (this.source?.kind === "turn") this.choose({ kind: "turn" }, cx);
  }

  /** Something was done in the thread: reads again once it settles. */
  updated(cx) {
    const seen = this.detail ? `${this.threadId} ${this.detail.summary.status.kind} ${this.detail.order.length}` : null;
    if (seen === this.seen) return;
    this.seen = seen;
    if (this.patch === null && !this.isLoading) return this.load(cx);
    cx.timer.after(AFTER_CHANGE_MS, (cx) => { if (this.seen === seen && isPanelViewShown("diff")) this.load(cx); });
  }

  command(name, cx) {
    if (name === "diff-search") this.openSearch(cx);
    if (name === "diff-layout") this.set("layout", this.choices.layout === "split" ? "stacked" : "split", cx);
    if (name === "diff-tree") this.toggleTree(cx);
    const [, kind] = name.match(/^diff-source-(working|branch|turn)$/) ?? [];
    if (kind) this.choose({ kind }, cx);
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────────────

  turns() {
    return turnsWithChanges(this.detail?.items ?? []);
  }

  async read() {
    const { source, gitFolder: folder } = this;
    const { ignoreSpace } = this.choices;
    if (source.kind === "turn") {
      const turn = source.turn ?? this.turns()[0]?.turn;
      return turn ? (await this.engine.rpc("thread.turnDiff", { id: this.threadId, turn })).patch : "";
    }
    if (source.kind === "commit") return (await this.engine.rpc("git.diff", { folder, scope: "commit", commit: source.hash, ignoreSpace })).patch;
    if (source.kind === "working") return (await this.engine.rpc("git.diff", { folder, scope: "working", ignoreSpace })).patch;
    this.readCommits();
    return (await this.engine.rpc("git.diff", { folder, scope: "branch", ignoreSpace, ...(source.base ? { base: source.base } : {}) })).patch;
  }

  async readCommits() {
    const { gitFolder: folder, source } = this;
    try {
      const [commits, { status }] = await Promise.all([
        this.engine.rpc("git.commits", { folder, ...(source.base ? { base: source.base } : {}) }),
        this.engine.rpc("git.status", { folder }),
      ]);
      if (this.gitFolder === folder) Object.assign(this, { commits, branch: status.branch });
    } catch (error) {
      if (this.gitFolder === folder) this.commits = { base: source.base ?? "", commits: [], problem: error.message };
    }
  }

  load(cx) {
    if (this.folder === null || (this.source.kind === "turn" && this.detail === null)) return;
    this.round += 1;
    const { round } = this;
    this.isLoading = true;
    cx.spawn(async (cx) => {
      try {
        const patch = await this.read();
        if (round !== this.round) return;
        this.problem = null;
        if (patch !== this.patch) this.take(patch, cx);
      } catch (error) {
        if (round !== this.round) return;
        this.problem = /not a git repository/i.test(error.message) ? "Ce dossier n'est pas un dépôt git : seul le dernier tour peut se comparer." : error.message;
      }
      this.isLoading = false;
      cx.notify();
    });
  }

  take(patch, cx) {
    const known = new Set(this.changes.map(({ path }) => path));
    const isFirst = this.patch === null;
    this.patch = patch;
    this.changes = inTreeOrder(parsePatch(patch));
    const folds = firstFolds(this.changes, this.choices.foldAll);
    this.folded = new Set(this.changes.map(({ path }) => path).filter((path) => (isFirst || !known.has(path) ? folds.has(path) : this.folded.has(path))));
    this.contexts = new Map();
    this.pictures = new Map([...this.pictures].filter(([path]) => this.changes.some((change) => change.path === path)));
    this.readPictures(cx);
    this.arrange();
    this.look();
  }

  readPictures(cx) {
    if (this.source.kind === "commit") return;
    for (const { path, binary, state } of this.changes.slice(0, 40)) {
      if (!binary || state === "deleted" || attachmentKind(path) !== "image" || this.pictures.has(path)) continue;
      cx.spawn(async (cx) => {
        const picture = await loadPicture(`${this.root}/${path}`);
        if (!picture || !this.changes.some((change) => change.path === path)) return;
        this.pictures.set(path, picture);
        this.arrange();
        cx.notify();
      });
    }
  }

  choose(source, cx) {
    this.source = source;
    if (source.kind !== "commit") { this.kind = source.kind; keep("source", source.kind); }
    this.forget();
    this.load(cx);
    cx.notify();
  }

  // ── Arranging ───────────────────────────────────────────────────────────────────────────────

  get shownChanges() {
    return this.choices.hideTests ? this.changes.filter(({ path }) => !isTestPath(path)) : this.changes;
  }

  /** Works out every row again. Called when something changed, never while drawing. */
  arrange() {
    const changes = this.shownChanges;
    const widest = Math.max(99, ...changes.map(({ hunks }) => { const last = hunks.at(-1); return last ? Math.max(last.oldStart + last.oldCount, last.newStart + last.newCount) : 0; }));
    this.gutter = gutterWidth(widest);
    const width = this.choices.layout === "split" ? (this.size.width - 1) / 2 : this.size.width;
    this.columns = this.choices.wrap && this.size.width > 0 ? columnsIn(width, this.gutter) : Infinity;
    this.rows = diffRows(changes, { folded: this.folded, layout: this.choices.layout, columns: this.columns, limits: this.limits, contexts: this.contexts, pictures: this.pictures });
    this.tops = rowTops(this.rows);
    this.heights = this.rows.map(({ height }) => height);
    this.widestText = this.choices.wrap ? 0 : Math.max(0, ...changes.flatMap(({ hunks }) => hunks.flatMap(({ lines }) => lines.map(({ text }) => shownText(text).length))));
    if (this.choices.wrap) this.scrollX = 0;
    this.follow();
  }

  set(name, value, cx) {
    this.choices[name] = value;
    keep(name, value);
    if (name === "ignoreSpace") return this.load(cx), cx.notify();
    if (name === "foldAll") this.folded = firstFolds(this.changes, value);
    this.arrange();
    cx.notify();
  }

  resized(size, cx) {
    const zoom = zoomOf();
    const next = { width: size.width / zoom, height: size.height / zoom };
    if (next.width === this.size.width && next.height === this.size.height) return;
    this.size = next;
    this.arrange();
    cx.notify();
  }

  /** The file whose title is hidden above the list: it is drawn over it. */
  follow() {
    const top = this.scroll?.offset().y ?? 0;
    const at = rowAt(this.tops, top);
    const row = this.rows[at];
    const title = row && this.rows.findLast?.((one, index) => index <= at && one.kind === "file");
    this.sticky = title && top > this.tops[this.rows.indexOf(title)] && row.kind !== "space" ? title : null;
  }

  scrolled(event, cx) {
    const sideways = !this.choices.wrap && Math.abs(event.delta.x) > Math.abs(event.delta.y);
    if (sideways) {
      const most = Math.max(0, (this.widestText + 4) * 7.3 - this.size.width / (this.choices.layout === "split" ? 2 : 1) + this.gutter);
      this.scrollX = Math.min(most, Math.max(0, this.scrollX - event.delta.x / zoomOf()));
      cx.notify();
      return;
    }
    cx.timer.after(24, (cx) => {
      const before = this.sticky?.key;
      this.follow();
      if (this.sticky?.key !== before) cx.notify();
    });
  }

  goToRow(index, cx) {
    if (index < 0) return;
    this.scroll.scroll_to_item(index, "top");
    cx.timer.after(60, (cx) => { this.follow(); cx.notify(); });
  }

  fold(path, cx) {
    if (!this.folded.delete(path)) this.folded.add(path);
    const wasAbove = this.sticky?.path === path;
    this.arrange();
    if (wasAbove) this.goToRow(this.rows.findIndex((row) => row.path === path), cx);
    cx.notify();
  }

  foldEvery(cx) {
    const paths = this.shownChanges.map(({ path }) => path);
    this.folded = paths.every((path) => this.folded.has(path)) ? new Set() : new Set(paths);
    this.arrange();
    cx.notify();
  }

  reveal(path, cx) {
    this.folded.delete(path);
    this.arrange();
    this.goToRow(this.rows.findIndex((row) => row.kind === "file" && row.path === path), cx);
    cx.notify();
  }

  /** Opens hidden lines, read from the file as it is now, if the diff still describes it. */
  openGap({ path, gap }, cx) {
    if (gap.count === null) return;
    const known = this.contexts.get(path);
    if (known) return this.widen(known, gap, cx);
    const change = this.changes.find((one) => one.path === path);
    cx.spawn(async (cx) => {
      const file = await this.engine.rpc("files.read", { folder: this.root, path }).catch(() => null);
      const lines = file?.kind === "text" ? file.text.split("\n") : null;
      if (lines?.at(-1) === "") lines.pop();
      if (!lines || !matchesFile(change, lines)) {
        notify({ title: "Lignes indisponibles", body: "Le fichier a changé depuis cette version : ses autres lignes ne correspondent plus.", level: "info" });
        return;
      }
      const context = { lines, opened: new Map() };
      this.contexts.set(path, context);
      this.widen(context, gap, cx);
    });
  }

  widen(context, gap, cx) {
    const opened = context.opened.get(gap.index) ?? { top: 0, bottom: 0 };
    const step = gap.count <= CONTEXT_STEP * 2 ? gap.count : CONTEXT_STEP;
    context.opened.set(gap.index, { top: opened.top + step, bottom: opened.bottom + (step === gap.count ? 0 : step) });
    this.arrange();
    cx.notify();
  }

  // ── Pointer: rows are drawn by a virtual list, which takes no handler, so a press is placed from the heights ──

  spotOf(event) {
    const zoom = zoomOf();
    const x = (event.local_position?.x ?? 0) / zoom;
    const y = (event.local_position?.y ?? 0) / zoom;
    const at = rowAt(this.tops, y + this.scroll.offset().y);
    return { x, y, at, row: this.rows[at] ?? null, side: this.choices.layout === "split" ? (x < this.size.width / 2 ? "before" : "after") : null };
  }

  pressed(event, cx) {
    const { x, y, at, row, side } = this.spotOf(event);
    if (row === null) return;
    if (row.kind === "file") {
      const fromEnd = this.size.width - 4 - x;
      if (fromEnd < FILE_BUTTON) this.openFileMenu(row, { x, y }, cx);
      else if (fromEnd < FILE_BUTTON * 2) this.copyPath(row.path, cx);
      else this.fold(row.path, cx);
    } else if (row.kind === "gap") this.openGap(row, cx);
    else if (row.kind === "more") { this.limits.set(row.path, (this.limits.get(row.path) ?? LINES_FIRST) + LINES_MORE); this.arrange(); cx.notify(); }
    else if (row.kind === "line" || row.kind === "pair") {
      const from = event.modifiers.shift && this.lastSpot?.path === row.path && this.lastSpot.side === side ? this.lastSpot.at : at;
      this.lastSpot = { path: row.path, at: from, side };
      this.pressing = { from, to: at, side };
      this.chooseLines(cx);
    }
  }

  dragged(event, cx) {
    if (this.pressing === null) return;
    if (event.pressed_button !== "left") { this.pressing = null; return; }
    const { at, row } = this.spotOf(event);
    if (row === null || at === this.pressing.to || row.path !== this.rows[this.pressing.from]?.path) return;
    this.pressing.to = at;
    this.chooseLines(cx);
  }

  chooseLines(cx) {
    const { from, to, side } = this.pressing;
    const { path } = this.rows[from];
    const lines = linesBetween(this.rows, from, to, side);
    if (lines.length === 0) return;
    const quoted = lines.every(({ after }) => after === null) ? "before" : "after";
    const numbers = lines.map((line) => line[quoted]).filter((number) => number !== null);
    const isDiff = lines.some(({ sign }) => sign !== " ");
    this.comments.choose({ path: this.pathFromFolder(path), start: Math.min(...numbers), end: Math.max(...numbers), side: quoted, isDiff, code: lines.map(({ sign, text }) => (isDiff ? sign : "") + text).join("\n"), lineIds: lines.map(lineId) }, cx);
  }

  released(cx) {
    if (this.pressing === null) return;
    this.pressing = null;
    this.comments.startWriting();
    cx.notify();
  }

  /** Git counts paths from the repository's root; the thread may work in a folder below it. */
  pathFromFolder(path) {
    return `${this.root}/${path}`.startsWith(`${this.folder}/`) ? `${this.root}/${path}`.slice(this.folder.length + 1) : `${this.root}/${path}`;
  }

  // ── Files ───────────────────────────────────────────────────────────────────────────────────

  copyPath(path, cx) {
    cx.write_to_clipboard(this.pathFromFolder(path));
    notify({ title: "Chemin copié", body: this.pathFromFolder(path), level: "success", timeout: 2000 });
  }

  openFileMenu(row, at, cx) {
    this.menu = { id: "file", row, at };
    cx.notify();
    if (this.editors) return;
    cx.spawn(async (cx) => { this.editors = (await this.engine.rpc("machine.editors")).editors; cx.notify(); });
  }

  fileItems({ change }) {
    const { path } = change;
    const firstLine = change.hunks[0]?.lines.find(({ sign, after }) => sign === "+" && after !== null)?.after ?? change.hunks[0]?.newStart ?? null;
    const gone = change.state === "deleted";
    return [
      { label: "Ouvrir dans le panneau", icon: "file-text", disabled: gone, run: () => openFileInPanel({ path: `${this.root}/${path}`, line: firstLine }) },
      ...(this.editors ?? []).map((editor) => ({ label: editor.id === "finder" ? "Montrer dans le Finder" : `Ouvrir dans ${editor.label}`, icon: editor.id === "finder" ? "folder-open" : "code", disabled: gone,
        run: (cx) => this.engine.act(cx, "machine.open", { folder: this.folder, editor: editor.id, file: `${this.root}/${path}`, ...(firstLine ? { line: firstLine } : {}) }) })),
      "separator",
      { label: "Copier le chemin", icon: "copy", run: (cx) => this.copyPath(path, cx) },
      { label: "Copier le chemin complet", icon: "copy", run: (cx) => cx.write_to_clipboard(`${this.root}/${path}`) },
    ];
  }

  // ── Search ──────────────────────────────────────────────────────────────────────────────────

  openSearch(cx) {
    if (!this.search) {
      this.search = InputState.new({ placeholder: "Chercher dans les modifications" });
      this.search.on("change", (_event, cx) => { this.look(); this.showMatch(cx); });
      this.search.on("submit", (event, cx) => this.stepMatch(event?.shift ? -1 : 1, cx));
    }
    this.isSearching = true;
    this.look();
    cx.notify();
    cx.timer.after(30, () => this.search.focus());
  }

  closeSearch(cx) {
    this.isSearching = false;
    this.search.blur();
    this.look();
    cx.notify();
  }

  look() {
    this.matches = this.isSearching ? findInDiff(this.shownChanges, this.search.value()) : [];
    this.matchAt = Math.min(this.matchAt, Math.max(0, this.matches.length - 1));
  }

  stepMatch(by, cx) {
    if (this.matches.length === 0) return;
    this.matchAt = (this.matchAt + by + this.matches.length) % this.matches.length;
    this.showMatch(cx);
  }

  showMatch(cx) {
    const match = this.matches[this.matchAt];
    cx.notify();
    if (!match) return;
    const holds = (row) => row.path === match.path && [row.line, row.left, row.right].some((line) => line && lineId(line) === match.id);
    let index = this.rows.findIndex(holds);
    if (index < 0) {
      this.folded.delete(match.path);
      this.limits.set(match.path, Infinity);
      this.arrange();
      index = this.rows.findIndex(holds);
    }
    this.scroll.scroll_to_item(index, "center");
    cx.timer.after(60, (cx) => { this.follow(); cx.notify(); });
  }

  matchesIn(path) {
    const byLine = new Map();
    this.matches.forEach((match, index) => {
      if (match.path === path) byLine.set(match.id, [...(byLine.get(match.id) ?? []), { start: match.start, end: match.end, current: index === this.matchAt }]);
    });
    return byLine;
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────

  get treeShown() { return this.treeWanted ?? this.panelWidth >= TREE_FITS; }

  toggleTree(cx) {
    this.treeWanted = !this.treeShown;
    keep("tree", this.treeWanted);
    cx.notify();
  }

  render() {
    const t = tokens();
    const zoom = zoomOf();
    const comments = this.comments?.render(t) ?? null;
    return panelFrame("diff", t, [
      this.header(t),
      ...(this.isSearching ? [this.searchBar(t)] : []),
      h_flex().id("diff-body").flex_1().min_h(0).w_full().items_stretch().on_size_change((size, cx) => { this.panelWidth = size.width / zoom; cx.notify(); })
        .child(v_flex().flex_1().min_w(0).h_full().child(this.body(t)))
        .when(this.treeShown && this.shownChanges.length > 0, (el) => el.child(this.tree(t))),
      ...(comments ? [comments] : []),
    ], this.engine);
  }

  sourceLabel() {
    const { source } = this;
    if (!source) return "Modifications";
    if (source.kind === "turn") return source.turn ? this.turns().find(({ turn }) => turn === source.turn)?.asked || "Un tour" : "Dernier tour";
    return { working: "Non commité", branch: "Toute la branche", commit: source.subject }[source.kind];
  }

  header(t) {
    const close = (cx) => { this.menu = null; cx.notify(); };
    const totals = totalsOf(this.shownChanges);
    const look = diffLook(this.choices.palette);
    const { layout } = this.choices;
    const hasFiles = this.shownChanges.length > 0;
    const allFolded = hasFiles && this.shownChanges.every(({ path }) => this.folded.has(path));
    const isOpen = this.menu?.id === "source";
    const source = popover("diff-source", h_flex().id("diff-source-button").h(26).max_w(190).px(8).gap(5).items_center().rounded(RADIUS.md).bg(t.accent).text_size(TEXT.note).font_medium().cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => { this.menu = isOpen ? null : { id: "source", level: null }; if (!isOpen && !this.commits) cx.spawn(async (cx) => { await this.readCommits(); cx.notify(); }); cx.notify(); })
      .child(div().min_w(0).truncate().child(this.sourceLabel())).child(icon("chevron-down", 12, t.muted)),
    isOpen ? menuSurface("diff-source-menu", t, this.sourceItems(), close, { width: 300, tallest: 460 }) : null, close);
    return toolbar("diff-toolbar", t)
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().when(this.repositories.length > 1, (el) => el.child(this.repositoryPicker(t, close))).child(source)
        .when(this.source?.kind === "commit", (el) => el.child(div().flex_none().font_family(monoFont()).text_size(TEXT.small).text_color(t.muted).child(this.source.hash.slice(0, 7))))
        .when(this.source?.kind === "branch", (el) => el.child(this.basePicker(t, close))))
      .when(hasFiles, (el) => el.child(h_flex().px(4).flex_none().child(diffStat(totals.added, totals.removed, { ...t, added: look.added, removed: look.removed }, { size: TEXT.small }))))
      .child(iconButton("diff-refresh", this.isLoading ? "loader-circle" : "refresh-cw", "Relire les modifications", t, (cx) => { this.load(cx); cx.notify(); }, { size: 26, glyph: 13, disabled: this.isLoading }))
      .child(toolButton("diff-fold", allFolded ? "chevrons-up-down" : "chevrons-down-up", allFolded ? "Tout déplier" : "Tout replier", t, (cx) => this.foldEvery(cx), { disabled: !hasFiles }))
      .child(toolButton("diff-split", layout === "split" ? "columns-2" : "rows-3", layout === "split" ? "Afficher avant et après l'un sous l'autre" : "Afficher avant et après côte à côte", t, (cx) => this.set("layout", layout === "split" ? "stacked" : "split", cx)))
      .child(iconButton("diff-search", "search", "Chercher dans les modifications", t, (cx) => (this.isSearching ? this.closeSearch(cx) : this.openSearch(cx)), { size: 26, glyph: 13, on: Boolean(this.isSearching) }))
      .child(iconButton("diff-tree-toggle", "folder-tree", this.treeShown ? "Masquer les fichiers" : "Afficher les fichiers", t, (cx) => this.toggleTree(cx), { size: 26, glyph: 13, on: this.treeShown }))
      .child(popover("diff-more", iconButton("diff-more-button", "sliders-horizontal", "Affichage", t, (cx) => { this.menu = this.menu?.id === "more" ? null : { id: "more" }; cx.notify(); }, { size: 26, glyph: 13 }),
        this.menu?.id === "more" ? menuSurface("diff-more-menu", t, this.displayItems(), close, { width: 260 }) : null, close, { corner: "top_right" }));
  }

  repositoryPicker(t, close) {
    const isOpen = this.menu?.id === "repository";
    const chosen = this.repositories.find(({ path }) => path === this.gitFolder);
    return popover("diff-repository", h_flex().id("diff-repository-button").h(26).max_w(150).px(7).gap(5).items_center().rounded(RADIUS.md).text_size(TEXT.note).cursor_pointer().tooltip("Dépôt comparé").hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => { this.menu = isOpen ? null : { id: "repository" }; cx.notify(); }).child(icon("folder-git-2", 13, t.muted)).child(div().min_w(0).truncate().child(baseName(chosen?.name ?? this.gitFolder))).child(icon("chevron-down", 12, t.muted)),
    isOpen ? menuSurface("diff-repository-menu", t, this.repositories.map(({ path, name }) => ({ label: name, icon: "folder-git-2", checked: path === this.gitFolder, run: (cx) => this.chooseRepository(path, cx) })), close, { width: 280, tallest: 360 }) : null, close);
  }

  displayItems() {
    const { wrap, ignoreSpace, hideTests, palette, foldAll } = this.choices;
    const tests = this.changes.filter(({ path }) => isTestPath(path)).length;
    const flip = (name) => (cx) => this.set(name, !this.choices[name], cx);
    return [
      { label: "Retour à la ligne", icon: "corner-down-right", checked: wrap, staysOpen: true, run: flip("wrap") },
      { label: "Ignorer les espaces", icon: "minus", checked: ignoreSpace, staysOpen: true, disabled: this.source?.kind === "turn", run: flip("ignoreSpace") },
      { label: "Masquer les tests", icon: "eye-off", checked: hideTests, staysOpen: true, value: tests > 0 ? String(tests) : "", run: flip("hideTests") },
      { label: "Ouvrir les fichiers repliés", icon: "chevron-right", checked: foldAll, staysOpen: true, run: flip("foldAll") },
      "separator", { title: "Couleurs" },
      ...PALETTES.map((name) => ({ label: PALETTE_LABELS[name], checked: name === palette, run: (cx) => this.set("palette", name, cx) })),
    ];
  }

  sourceItems() {
    const { source } = this;
    const { level } = this.menu;
    const now = Date.now();
    const back = { label: "Retour", icon: "chevron-left", staysOpen: true, run: (cx) => { this.menu = { id: "source", level: null }; cx.notify(); } };
    const goTo = (name) => (cx) => { this.menu = { id: "source", level: name }; cx.notify(); };
    const turns = this.turns();
    if (level === "turns") return [back, "separator", ...turns.slice(0, TURNS_LISTED).map(({ turn, asked, at, files }) => ({ label: asked || "Sans message", detail: plural(files, "fichier"), value: clock(at, now), checked: source.turn === turn, run: (cx) => this.choose({ kind: "turn", turn }, cx) }))];
    if (level === "commits") {
      const { commits = [], problem = null } = this.commits ?? {};
      const said = problem ?? (this.commits ? "Aucun commit sur cette branche" : "Lecture des commits…");
      return [back, "separator", ...(commits.length === 0 ? [{ label: said, disabled: true, run: () => {} }] : []),
        ...commits.slice(0, COMMITS_LISTED).map(({ hash, subject, at, added, removed }) => ({ label: subject, detail: `${hash.slice(0, 7)}  +${added} −${removed}`, value: ago(at, now), hint: subject, checked: source.hash === hash, run: (cx) => this.choose({ kind: "commit", hash, subject }, cx) }))];
    }
    return [
      { label: "Toute la branche", detail: "Depuis sa base", icon: "git-branch", checked: source?.kind === "branch", run: (cx) => this.choose({ kind: "branch" }, cx) },
      { label: "Non commité", detail: "Le dossier contre le dernier commit", icon: "file-pen", checked: source?.kind === "working", run: (cx) => this.choose({ kind: "working" }, cx) },
      { label: "Dernier tour", detail: "Ce que Claude vient de modifier", icon: "sparkles", disabled: turns.length === 0, checked: source?.kind === "turn" && !source.turn, run: (cx) => this.choose({ kind: "turn" }, cx) },
      "separator",
      { label: "Un tour…", icon: "history", staysOpen: true, disabled: turns.length === 0, value: turns.length > 0 ? String(turns.length) : "", run: goTo("turns") },
      { label: "Un commit…", icon: "git-commit-horizontal", staysOpen: true, value: this.commits ? String(this.commits.commits.length) : "", run: goTo("commits") },
    ];
  }

  basePicker(t, close) {
    const isOpen = this.menu?.id === "base";
    const base = this.source.base ?? this.commits?.base ?? "…";
    const open = (cx) => {
      this.menu = isOpen ? null : { id: "base" };
      cx.notify();
      if (isOpen) return;
      this.baseSearch ??= InputState.new({ placeholder: "Chercher une branche" });
      this.baseSearch.set_value("");
      this.baseSearch.on("change", (_event, cx) => cx.notify());
      cx.timer.after(30, () => this.baseSearch.focus());
      if (!this.branches) cx.spawn(async (cx) => { this.branches = await this.engine.rpc("git.branches", { folder: this.gitFolder }); cx.notify(); });
    };
    return h_flex().min_w(0).gap(4).items_center().text_size(TEXT.note).text_color(t.muted)
      .when(Boolean(this.branch) && this.panelWidth > 460, (el) => el.child(div().max_w(130).truncate().child(this.branch)).child(icon("arrow-right", 12)))
      .child(popover("diff-base", h_flex().id("diff-base-button").h(26).max_w(150).px(6).gap(4).items_center().rounded(RADIUS.md).cursor_pointer().tooltip(`Comparer avec ${base}`).hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_event, cx) => open(cx)).child(div().min_w(0).truncate().child(base)).child(icon("chevron-down", 12)),
      isOpen ? this.baseMenu(t, close) : null, close));
  }

  baseMenu(t, close) {
    const query = this.baseSearch.value().trim().toLowerCase();
    const found = (this.branches ?? []).filter(({ name, current }) => !current && name.toLowerCase().includes(query)).slice(0, 60);
    const choose = (base) => (cx) => this.choose({ kind: "branch", ...(base ? { base } : {}) }, cx);
    return v_flex().w(280).gap(4)
      .child(h_flex().h(30).px(10).items_center().rounded(RADIUS.lg).border_1().border_color(t.borderStrong).bg(t.popover).child(Input.new(this.baseSearch)))
      .child(menuSurface("diff-base-menu", t, [
        { label: "Automatique", detail: "La branche par défaut du dépôt", checked: !this.source.base, run: choose(null) }, "separator",
        ...(this.branches === null ? [{ label: "Lecture des branches…", disabled: true, run: () => {} }] : found.map(({ name, remote }) => ({ label: name, value: remote ? "distante" : "", checked: this.source.base === name, run: choose(name) }))),
      ], close, { width: 280, tallest: 320 }));
  }

  searchBar(t) {
    const count = this.matches.length;
    return h_flex().id("diff-search-bar").h(38).w_full().px(10).gap(6).flex_none().items_center().border_b_1().border_color(t.borderSoft)
      .child(icon("search", 13, t.muted)).child(div().flex_1().min_w(0).text_size(TEXT.row).child(Input.new(this.search)))
      .child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(this.search.value() === "" ? "" : count === 0 ? "Aucun résultat" : `${this.matchAt + 1} sur ${count}`))
      .child(iconButton("match-before", "chevron-up", "Résultat précédent (Maj Entrée)", t, (cx) => this.stepMatch(-1, cx), { size: 24, disabled: count === 0 }))
      .child(iconButton("match-after", "chevron-down", "Résultat suivant (Entrée)", t, (cx) => this.stepMatch(1, cx), { size: 24, disabled: count === 0 }))
      .child(iconButton("search-close", "x", "Fermer la recherche", t, (cx) => this.closeSearch(cx), { size: 24 }));
  }

  body(t) {
    if (this.folder === null) return emptyState("diff-none", "file-diff", "Aucun thread ouvert", "Ouvre un thread pour voir ce qui a changé dans son dossier.", t);
    if (this.problem) return div().p(12).child(notice("diff-problem", this.problem, "warning", t));
    if (this.patch === null) return v_flex().p(14).gap(12).children([220, 380, 300, 420, 260].map((width) => skeletonLine(width, t)));
    if (this.changes.length === 0) return emptyState("diff-empty", "check-check", "Rien n'a changé", this.source.kind === "turn" ? "Claude n'a modifié aucun fichier dans ce tour." : "Il n'y a aucune différence pour ce choix.", t);
    if (this.shownChanges.length === 0) return emptyState("diff-tests", "eye-off", `${plural(this.changes.length, "fichier de test masqué", "fichiers de test masqués")}`, "", t, { action: button("show-tests", "Afficher les tests", "outline", t, (cx) => this.set("hideTests", false, cx)) });
    return this.list(t);
  }

  list(t) {
    const { rows } = this;
    const common = { t, look: diffLook(this.choices.palette), gutter: this.gutter, columns: this.columns, scrollX: this.scrollX };
    const places = new Map();
    const placeOf = (path) => {
      if (!places.has(path)) places.set(path, { ...placeFor(path, common), matches: this.matchesIn(path), marked: this.comments.markedLines(this.pathFromFolder(path)) });
      return places.get(path);
    };
    const menuOpen = this.menu?.id === "file";
    const close = (cx) => { this.menu = null; cx.notify(); };
    return div().id("diff-list").relative().flex_1().min_h(0).w_full().overflow_hidden().bg(isDark() ? t.code : t.background)
      .on_size_change((size, cx) => this.resized(size, cx))
      .on_mouse_down("left", (event, cx) => this.pressed(event, cx))
      .on_mouse_down("right", (event, cx) => { const { x, y, row } = this.spotOf(event); const title = row && this.rows.find((one) => one.kind === "file" && one.path === row.path); if (title) this.openFileMenu(title, { x, y }, cx); })
      .on_mouse_move((event, cx) => this.dragged(event, cx)).on_window_mouse_up("left", (_event, cx) => this.released(cx))
      .on_scroll_wheel((event, cx) => this.scrolled(event, cx))
      .child(v_virtual_list(LIST, rows.length, this.heights, (index) => rows[index].key, (range) => rows.slice(range.start, range.end).map((row) => diffRow(row, placeOf(row.path)))).track_scroll(this.scroll).absolute().inset_0())
      .when(this.sticky !== null, (el) => el.child(this.stickyTitle(placeOf(this.sticky.path), t)))
      .child(Scrollbar.vertical(LIST).absolute().inset_0())
      .when(menuOpen, (el) => el.child(pointerMenu("diff-file-menu", this.menu.at, menuSurface("diff-file-items", t, this.fileItems(this.menu.row), close, { width: 250 }), close)));
  }

  stickyTitle(place, t) {
    const row = this.sticky;
    return div().id("diff-sticky").absolute().top(0).left(0).right(0).h(FILE_HEIGHT).shadow_sm().cursor_pointer().on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click((_event, cx) => this.fold(row.path, cx))
      .child(fileTitle(row, place, [
        iconButton("sticky-copy", "copy", "Copier le chemin", t, (cx) => this.copyPath(row.path, cx), { size: FILE_BUTTON, glyph: 13 }),
        iconButton("sticky-more", "ellipsis", "Actions sur le fichier", t, (cx) => this.openFileMenu(row, { x: this.size.width - 30, y: FILE_HEIGHT }, cx), { size: FILE_BUTTON, glyph: 13 }),
      ]));
  }

  tree(t) {
    const rows = treeRows(this.shownChanges, this.closedFolders);
    const look = diffLook(this.choices.palette);
    const current = this.sticky?.path;
    const tones = { added: look.added, deleted: look.removed, renamed: t.info, modified: t.info };
    return v_flex().w(Math.min(TREE_WIDTH, this.panelWidth * 0.42)).h_full().flex_none().border_l_1().border_color(t.border)
      .child(h_flex().h(32).px(12).flex_none().items_center().justify_between().text_size(TEXT.note).child(div().font_medium().child("Fichiers")).child(div().text_color(t.muted).child(String(this.shownChanges.length))))
      .child(div().flex_1().min_h(0).relative()
        .child(v_virtual_list(TREE, rows.length, TREE_ROW, (index) => `${rows[index].kind}\n${rows[index].path}`, (range) => rows.slice(range.start, range.end).map((row) => h_flex().w_full().h(TREE_ROW).pl(10 + row.depth * 12).pr(8).gap(6).items_center().text_size(TEXT.note).cursor_pointer()
          .text_color(row.kind === "folder" ? t.muted : t.foreground).when(row.path === current, (el) => el.bg(t.accent)).hover((s) => s.bg(t.hover))
          .child(row.kind === "folder" ? icon(row.isOpen ? "chevron-down" : "chevron-right", 12, t.faint) : icon("file", 12, tones[row.entry.state]))
          .child(div().flex_1().min_w(0).truncate().child(row.name))
          .when(row.kind === "file", (el) => el.child(div().flex_none().text_size(TEXT.small).text_color(tones[row.entry.state]).child({ added: "A", deleted: "D", renamed: "R", modified: "M" }[row.entry.state])))))
          .on_item_click((key, cx) => this.pressedTree(key, cx)).track_scroll(this.treeScroll).absolute().inset_0())
        .child(Scrollbar.vertical(TREE).absolute().inset_0()));
  }

  pressedTree(key, cx) {
    const [kind, path] = key.split("\n");
    if (kind === "file") return this.reveal(path, cx);
    if (!this.closedFolders.delete(path)) this.closedFolders.add(path);
    cx.notify();
  }
}

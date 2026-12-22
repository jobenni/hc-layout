// The files of the thread's folder: a tree, a search by name or in the text, and the file opened, read or edited.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar, VirtualListScrollHandle, v_virtual_list } from "gpui-base";
import { notify, watchFolder, window as appWindow } from "herdr";
import { button, emptyState, iconButton, notice, segmented, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { baseName, plural } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, pointerMenu, popover } from "../ui/menu.js";
import { RADIUS, TEXT, tokens, zoomOf } from "../ui/tokens.js";
import { LineComments } from "./diff-comments.js";
import { mentionInComposer } from "./diff-quotes.js";
import { ThreadPanel, expectedWidth, isPanelViewShown, panelFrame, toolButton, toolbar } from "./diff-tabs.js";
import { OpenFile } from "./files-document.js";
import { crumbsOf, fileRows, foldersAbove, markedPieces, pathIn, searchRows, selectedLines } from "./files-model.js";
import { FILE_ASKED, takeAskedFile } from "./files-request.js";
import { fileBody } from "./files-viewer.js";
import { codeFont } from "./settings-preferences.js";
import { execHome } from "../client.js";

const LIST = "file-list";
const ROW = 28;
const TREE_WIDTH = 230;
/** The narrowest panel that holds the file and the tree side by side. */
const BOTH_FIT = 640;
const TYPED_PAUSE_MS = 180;
const WATCH_PAUSE_MS = 1000;
const STALE_CHECK_MS = 3000;
const FILES_KEPT = 8;
const FOUND_MAX = 200;

const STATE_TONES = { modified: "info", added: "added", untracked: "added", deleted: "removed", renamed: "info", conflicted: "warning" };
const STATE_LETTERS = { modified: "M", added: "A", untracked: "U", deleted: "D", renamed: "R", conflicted: "!" };
const STATE_WORDS = { modified: "modifié", added: "ajouté", untracked: "nouveau, pas suivi par git", deleted: "supprimé", renamed: "renommé", conflicted: "en conflit" };
const GLYPHS = [[/\.(png|jpe?g|gif|webp|svg|ico|heic|avif)$/i, "file-image"], [/\.(md|mdx|txt|pdf|docx?|rtf)$/i, "file-text"], [/\.(m?[jt]sx?|c[jt]s|py|rs|go|cs|java|kt|swift|rb|php|c|h|cpp|sh|css|html|vue|sql|json|ya?ml|toml)$/i, "file-code"]];
const glyphOf = (path) => GLYPHS.find(([pattern]) => pattern.test(path))?.[1] ?? "file";

const NOTHING_FOUND = { query: null, entries: [], matches: [], truncated: false, regexError: null };

export class FilesScreen extends ThreadPanel {
  constructor(engine) {
    super(engine);
    this.width = expectedWidth();
    this.mode = "names";
    this.options = { caseSensitive: false, wholeWord: false, regex: false };
    this.menu = null;
    this.forget();
  }

  forget() {
    this.listed = new Map();
    this.openFolders = new Set();
    this.problem = null;
    this.found = NOTHING_FOUND;
    this.foldedResults = new Set();
    this.files = [];
    this.file = null;
    this.treeWanted = false;
    this.isStale = false;
  }

  started(cx) {
    this.scroll = VirtualListScrollHandle.new();
    this.search = InputState.new({ placeholder: "Chercher un fichier" });
    this.search.on("change", (_event, cx) => this.typed(cx));
    this.search.on("submit", (_event, cx) => { const [first] = this.found.entries; if (this.mode === "names" && first && this.search.value()) this.show(first.path, null, cx); });
    this.comments = new LineComments(() => this.threadId);
    cx.timer.every(STALE_CHECK_MS, (cx) => {
      if (!this.isShown()) return;
      this.file?.followAppearance();
      this.file?.reader?.look?.(cx);
      if (this.isStale) this.refresh(cx);
    });
  }

  isShown() {
    return appWindow()?.visible !== false && isPanelViewShown("files");
  }

  threadChanged() {
    this.comments.load();
  }

  folderChanged(cx) {
    for (const file of this.files) file.close(cx);
    this.watch?.cancel();
    this.forget();
    this.search.set_value("");
    if (this.folder === null) return;
    this.list("", cx);
    this.follow(cx);
    this.takeRequest(cx);
  }

  command(name, cx) {
    if (name === FILE_ASKED) this.takeRequest(cx);
    if (name === "files-find") this.startSearch("names", cx);
    if (name === "files-search") this.startSearch("text", cx);
    if (name === "files-save") this.file?.save(cx);
  }

  takeRequest(cx) {
    if (this.folder === null) return;
    const request = takeAskedFile();
    if (request) this.show(pathIn(this.folder, request.path), request.line, cx);
  }

  // ── The tree ────────────────────────────────────────────────────────────────────────────────

  list(path, cx) {
    const { folder } = this;
    cx.spawn(async (cx) => {
      try {
        const { entries } = await this.engine.rpc("files.list", { folder, path });
        if (folder !== this.folder) return;
        this.listed.set(path, entries);
        if (path === "") this.problem = null;
      } catch (error) {
        if (folder !== this.folder) return;
        this.openFolders.delete(path);
        this.listed.delete(path);
        if (path === "") this.problem = error.message;
      }
      cx.notify();
    });
  }

  /** Follows the folder while it is the one shown. A home folder is too much to watch: it is read again by hand. */
  follow(cx) {
    const { folder } = this;
    if (folder === execHome() || execHome().startsWith(`${folder}/`)) return;
    cx.spawn(async (cx) => {
      while (this.folder === folder) {
        this.watch = watchFolder(folder);
        const paths = await this.watch.catch(() => []);
        if (this.folder !== folder || paths.length === 0) return;
        this.isStale = true;
        if (this.isShown()) this.refresh(cx);
        await cx.sleep(WATCH_PAUSE_MS);
      }
    }, { owner: this.engine.owner });
  }

  refresh(cx) {
    this.isStale = false;
    for (const path of ["", ...this.openFolders]) this.list(path, cx);
    const { file } = this;
    if (file) cx.spawn((cx) => file.reread(cx));
  }

  toggleFolder(path, cx) {
    if (this.openFolders.delete(path)) return cx.notify();
    this.openFolders.add(path);
    this.list(path, cx);
    cx.notify();
  }

  foldAll(cx) {
    this.openFolders.clear();
    this.foldedResults = this.found.matches.length > 0 && this.foldedResults.size === 0 ? new Set(this.found.matches.map(({ path }) => path)) : new Set();
    cx.notify();
  }

  // ── Searching ───────────────────────────────────────────────────────────────────────────────

  startSearch(mode, cx) {
    this.setMode(mode, cx);
    if (this.file && !this.fitsBoth) this.treeWanted = true;
    cx.timer.after(30, () => this.search.focus());
  }

  setMode(mode, cx) {
    this.mode = mode;
    this.typed(cx);
    cx.notify();
  }

  typed(cx) {
    const query = this.search.value();
    if (query === "") { this.found = NOTHING_FOUND; cx.notify(); return; }
    cx.timer.after(TYPED_PAUSE_MS, (cx) => { if (this.search.value() === query) this.look(query, cx); });
  }

  look(query, cx) {
    const { folder, mode } = this;
    const params = { folder, query, ...(mode === "names" ? { limit: FOUND_MAX } : this.options) };
    cx.spawn(async (cx) => {
      let found;
      try {
        found = { ...NOTHING_FOUND, ...await this.engine.rpc(mode === "names" ? "files.find" : "files.search", params), query };
      } catch (error) {
        found = { ...NOTHING_FOUND, query, regexError: error.message };
      }
      if (this.folder !== folder || this.mode !== mode || this.search.value() !== query) return;
      this.found = found;
      this.foldedResults = new Set();
      cx.notify();
    });
  }

  flipOption(name, cx) {
    this.options[name] = !this.options[name];
    this.typed(cx);
    cx.notify();
  }

  // ── Files ───────────────────────────────────────────────────────────────────────────────────

  get fitsBoth() { return this.width >= BOTH_FIT; }

  show(path, line, cx) {
    this.menu = null;
    this.treeWanted = this.fitsBoth && this.treeWanted;
    let file = this.files.find((one) => one.path === path);
    if (file) {
      this.file = file;
      if (line !== null) file.goToLine(line, cx);
      cx.spawn((cx) => file.reread(cx));
    } else {
      file = new OpenFile(this.engine, this.folder, path);
      this.file = file;
      this.files = [...this.files, file];
      if (this.files.length > FILES_KEPT) this.files.splice(this.files.findIndex((one) => !one.isDirty), 1)[0].close(cx);
      cx.spawn((cx) => file.open(cx, line));
    }
    if (!path.startsWith("/")) for (const folder of foldersAbove(path)) if (folder !== "" && !this.openFolders.has(folder)) { this.openFolders.add(folder); this.list(folder, cx); }
    cx.notify();
  }

  close(file, cx) {
    const at = this.files.indexOf(file);
    file.close(cx);
    this.files = this.files.filter((one) => one !== file);
    if (this.file === file) this.file = this.files[Math.min(at, this.files.length - 1)] ?? null;
    cx.notify();
  }

  quoteSelection(cx) {
    const { file } = this;
    if (!file?.editor) return;
    const range = file.editor.selected_range();
    this.comments.choose({ path: file.path, side: "after", isDiff: false, ...selectedLines(file.editor.value(), range) }, cx);
    cx.timer.after(30, () => this.comments.startWriting());
  }

  openMenu(entry, at, cx) {
    this.menu = { id: "entry", entry, at };
    this.readEditors(cx);
    cx.notify();
  }

  readEditors(cx) {
    if (this.editors) return;
    cx.spawn(async (cx) => { this.editors = (await this.engine.rpc("machine.editors")).editors; cx.notify(); });
  }

  entryItems({ path, kind }) {
    const isFolder = kind === "directory";
    const full = path.startsWith("/") ? path : `${this.folder}/${path}`;
    const copy = (text, what) => (cx) => { cx.write_to_clipboard(text); notify({ title: what, body: text, level: "success", timeout: 2000 }); };
    return [
      isFolder ? null : { label: "Ouvrir", icon: "file-text", run: (cx) => this.show(path, null, cx) },
      ...(this.editors ?? []).map((editor) => ({ label: editor.id === "finder" ? "Montrer dans le Finder" : `Ouvrir dans ${editor.label}`, icon: editor.id === "finder" ? "folder-open" : "code", run: (cx) => this.engine.act(cx, "machine.open", { folder: isFolder && editor.id !== "finder" ? full : this.folder, editor: editor.id, ...(isFolder && editor.id !== "finder" ? {} : { file: full }) }) })),
      "separator",
      { label: "Citer dans le message", icon: "message-square-plus", run: () => mentionInComposer(path) },
      { label: "Copier le chemin", icon: "copy", run: copy(path, "Chemin copié") },
      { label: "Copier le chemin complet", icon: "copy", run: copy(full, "Chemin copié") },
    ];
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────

  render() {
    const t = tokens();
    const zoom = zoomOf();
    const comments = this.comments?.render(t) ?? null;
    const showsTree = this.file === null || this.treeWanted;
    const showsFile = this.file !== null && (this.fitsBoth || !this.treeWanted);
    return panelFrame("files", t, [
      h_flex().id("files-body").flex_1().min_h(0).w_full().items_stretch().relative().on_size_change((size, cx) => { this.width = size.width / zoom; cx.notify(); })
        .when(showsFile, (el) => el.child(this.viewer(t)))
        .when(showsTree, (el) => el.child(this.explorer(t, showsFile))),
      ...(comments ? [comments] : []),
    ], this.engine);
  }

  explorer(t, isBeside) {
    const query = this.search?.value() ?? "";
    const searching = query !== "";
    const isText = this.mode === "text";
    return v_flex().h_full().min_w(0).when(isBeside, (el) => el.w(TREE_WIDTH).flex_none().border_l_1().border_color(t.border)).when(!isBeside, (el) => el.flex_1())
      .child(toolbar("files-toolbar", t).gap(4)
        .child(h_flex().flex_1().min_w(0).h(28).px(8).gap(6).items_center().rounded(RADIUS.md).bg(t.accent).text_size(TEXT.row)
          .child(icon("search", 13, t.muted)).child(div().flex_1().min_w(0).when(Boolean(this.search), (el) => el.child(Input.new(this.search))))
          .when(searching, (el) => el.child(iconButton("files-clear", "x", "Effacer", t, (cx) => { this.search.set_value(""); this.found = NOTHING_FOUND; cx.notify(); }, { size: 18, glyph: 12 }))))
        .child(iconButton("files-refresh", "refresh-cw", "Relire les fichiers", t, (cx) => this.refresh(cx), { size: 26, glyph: 13 }))
        .child(toolButton("files-fold", "chevrons-down-up", "Tout replier", t, (cx) => this.foldAll(cx)))
        .when(this.file !== null && !isBeside, (el) => el.child(iconButton("files-back", "arrow-left", `Revenir à ${baseName(this.file.path)}`, t, (cx) => { this.treeWanted = false; cx.notify(); }, { size: 26, glyph: 14 }))))
      .child(h_flex().h(36).px(8).gap(2).flex_none().items_center()
        .child(segmented("files-mode", [{ id: "names", label: "Noms" }, { id: "text", label: "Contenu" }], this.mode, t, (mode, cx) => this.setMode(mode, cx)))
        .child(div().flex_1())
        .when(isText, (el) => el
          .child(toolButton("search-case", "case-sensitive", "Respecter la casse", t, (cx) => this.flipOption("caseSensitive", cx), { on: this.options.caseSensitive }))
          .child(toolButton("search-word", "whole-word", "Mot entier", t, (cx) => this.flipOption("wholeWord", cx), { on: this.options.wholeWord }))
          .child(toolButton("search-regex", "regex", "Expression régulière", t, (cx) => this.flipOption("regex", cx), { on: this.options.regex }))))
      .child(this.explorerBody(t, { query, searching, isText }));
  }

  explorerBody(t, { query, searching, isText }) {
    if (this.folder === null) return emptyState("files-none", "folder-tree", "Aucun thread ouvert", "Ouvre un thread pour parcourir son dossier.", t);
    if (this.problem) return div().p(12).child(notice("files-problem", this.problem, "warning", t));
    if (!searching) {
      if (!this.listed.has("")) return v_flex().p(14).gap(14).children([140, 190, 120, 210, 160].map((width) => skeletonLine(width, t)));
      return this.rowsList(t, fileRows(this.listed, this.openFolders), (row) => row.entry.path, (row) => this.treeRow(row, t));
    }
    if (this.found.query === null) return h_flex().p(14).gap(8).items_center().text_color(t.muted).child(spinner(13, t.muted)).child("Recherche…");
    const rows = isText ? searchRows(this.found.matches, this.foldedResults) : this.found.entries;
    const { matches, truncated, regexError } = this.found;
    const count = isText ? `${plural(matches.length, "résultat")} dans ${plural(new Set(matches.map(({ path }) => path)).size, "fichier")}` : plural(rows.length, "fichier");
    return v_flex().flex_1().min_h(0)
      .when(regexError !== null, (el) => el.child(div().px(8).pb(6).child(notice("files-regex", `Cherché comme du texte : ${regexError}`, "warning", t))))
      .child(div().px(14).pb(4).flex_none().text_size(TEXT.small).text_color(t.muted).child(rows.length === 0 ? `Aucun résultat pour « ${query} »` : `${count}${truncated ? ", et d'autres : précise ta recherche" : ""}`))
      .child(this.rowsList(t, rows, (row, index) => `${row.kind}\n${row.line ?? ""}\n${row.path}`, (row) => (isText ? this.resultRow(row, t) : this.foundRow(row, t))));
  }

  rowsList(t, rows, keyOf, draw) {
    const close = (cx) => { this.menu = null; cx.notify(); };
    return div().id("files-list").flex_1().min_h(0).w_full().relative()
      .on_mouse_down("right", (event, cx) => {
        const zoom = zoomOf();
        const at = { x: (event.local_position?.x ?? 0) / zoom, y: (event.local_position?.y ?? 0) / zoom };
        const row = rows[Math.floor((at.y + this.scroll.offset().y) / ROW)];
        if (row) this.openMenu(row.entry ?? { path: row.path, kind: "file" }, at, cx);
      })
      .child(v_virtual_list(LIST, rows.length, ROW, (index) => keyOf(rows[index], index), (range) => rows.slice(range.start, range.end).map(draw))
        .on_item_click((key, cx) => { const index = rows.findIndex((row, at) => keyOf(row, at) === key); if (index >= 0) this.pressedRow(rows[index], cx); }).track_scroll(this.scroll).absolute().inset_0())
      .child(Scrollbar.vertical(LIST).absolute().inset_0())
      .when(this.menu?.id === "entry", (el) => el.child(pointerMenu("entry-menu", this.menu.at, menuSurface("entry-items", t, this.entryItems(this.menu.entry), close, { width: 230 }), close)));
  }

  pressedRow(row, cx) {
    if (row.entry?.kind === "directory") return this.toggleFolder(row.entry.path, cx);
    if (row.entry) return this.show(row.entry.path, null, cx);
    if (row.kind === "line") return this.show(row.path, row.line, cx);
    if (row.kind === "file" && this.mode === "text") {
      if (!this.foldedResults.delete(row.path)) this.foldedResults.add(row.path);
      return cx.notify();
    }
    this.show(row.path, null, cx);
  }

  line(t, isOn) {
    return h_flex().w_full().h(ROW).px(8).gap(6).items_center().text_size(TEXT.row).cursor_pointer().hover((s) => s.bg(t.hover)).when(isOn, (el) => el.bg(t.accent));
  }

  treeRow({ entry, depth, isOpen, isLoading }, t) {
    const isFolder = entry.kind === "directory";
    const tone = entry.git ? t[STATE_TONES[entry.git]] : null;
    return this.line(t, entry.path === this.file?.path).pl(8 + depth * 14).when(entry.ignored, (el) => el.opacity(0.5))
      .child(isLoading ? spinner(12, t.muted) : isFolder ? icon(isOpen ? "chevron-down" : "chevron-right", 12, t.faint) : div().w(12).flex_none())
      .child(icon(isFolder ? (isOpen ? "folder-open" : "folder") : glyphOf(entry.name), 14, isFolder ? t.muted : t.faint))
      .child(div().flex_1().min_w(0).truncate().text_color(tone ?? t.foreground).child(entry.name))
      .when(entry.link, (el) => el.child(icon("link", 11, t.faint)))
      .when(tone !== null, (el) => el.child(isFolder ? div().size(6).mr(3).flex_none().rounded_full().bg(withAlpha(tone, 0.8)) : div().flex_none().text_size(TEXT.small).text_color(tone).child(STATE_LETTERS[entry.git])));
  }

  pieces(pieces, t, color) {
    return h_flex().min_w(0).overflow_hidden().whitespace_nowrap().children(pieces.map(({ text, isMatch }) => div().flex_none().text_color(isMatch ? t.foreground : color).when(isMatch, (el) => el.font_semibold().bg(withAlpha(t.warning, 0.25))).child(text)));
  }

  foundRow({ path, matched }, t) {
    const name = baseName(path);
    const from = path.length - name.length;
    return this.line(t, path === this.file?.path).child(icon(glyphOf(path), 14, t.faint))
      .child(div().flex_none().max_w("70%").overflow_hidden().child(this.pieces(markedPieces(name, matched, from), t, t.foreground)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.faint).child(path.slice(0, Math.max(0, from - 1))));
  }

  resultRow(row, t) {
    if (row.kind === "file") {
      return this.line(t, false).child(icon(row.isOpen ? "chevron-down" : "chevron-right", 12, t.faint)).child(icon(glyphOf(row.path), 14, t.faint)).child(div().flex_none().max_w("60%").truncate().font_medium().child(baseName(row.path)))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.faint).child(row.path.slice(0, -baseName(row.path).length - 1)))
        .child(div().flex_none().text_size(TEXT.small).text_color(t.muted).child(String(row.count)));
    }
    return this.line(t, false).font_family(codeFont()).text_size(TEXT.note).child(div().w(44).flex_none().text_right().text_color(t.faint).child(String(row.line))).child(this.pieces(row.pieces, t, t.muted));
  }

  viewer(t) {
    const { file } = this;
    return v_flex().flex_1().min_w(0).h_full()
      .when(this.files.length > 1, (el) => el.child(this.openTabs(t)))
      .child(this.fileBar(file, t))
      .when(file.conflict !== null, (el) => el.child(div().p(8).flex_none().child(this.conflictNotice(file, t))))
      .child(fileBody(file, t, this.width - (this.treeWanted && this.fitsBoth ? TREE_WIDTH : 0)));
  }

  openTabs(t) {
    return h_flex().id("open-files").h(34).w_full().px(8).gap(3).flex_none().items_center().overflow_x_scroll().border_b_1().border_color(t.borderSoft)
      .children(this.files.map((file, index) => h_flex().id(`open-file-${index}`).h(24).pl(8).pr(3).gap(4).flex_none().max_w(180).items_center().rounded(RADIUS.md).text_size(TEXT.note).cursor_pointer().tooltip(file.path)
        .text_color(file === this.file ? t.foreground : t.muted).when(file === this.file, (el) => el.bg(t.accent)).hover((s) => s.bg(t.hover)).on_click((_event, cx) => this.show(file.path, null, cx))
        .child(div().min_w(0).truncate().child(baseName(file.path))).child(iconButton(`close-file-${index}`, "x", "Fermer", t, (cx) => this.close(file, cx), { size: 18, glyph: 11 }))));
  }

  fileBar(file, t) {
    const parts = file.path.split("/").filter(Boolean);
    const close = (cx) => { this.menu = null; cx.notify(); };
    const states = { waiting: "Modifié", saving: "Enregistrement…", failed: "Pas enregistré" };
    const isMenuOpen = this.menu?.id === "file";
    const isText = file.editor !== null;
    const viewLabels = { rendered: { hint: "Lire", icon: "eye" }, table: { hint: "Tableau", icon: "layout-grid" }, notebook: { hint: "Lire", icon: "eye" }, picture: { hint: "Image", icon: "image" }, source: { hint: "Source", icon: "code" } };
    return toolbar("file-bar", t)
      .child(h_flex().id("file-crumbs").flex_1().min_w(0).gap(4).items_center().overflow_hidden().whitespace_nowrap().text_size(TEXT.note).tooltip(file.path)
        .child(icon(glyphOf(file.path), 14, t.muted))
        .children(this.crumbs(file, t))
        .child(div().flex_none().max_w(260).truncate().font_medium().child(parts.at(-1)))
        .when(Boolean(states[file.saveState]), (el) => el.child(div().flex_none().pl(4).text_size(TEXT.small).text_color(file.saveState === "failed" ? t.warning : t.muted).child(states[file.saveState])))
        .when(file.facts?.kind === "text" && !file.facts.writable, (el) => el.child(div().flex_none().pl(4).text_size(TEXT.small).text_color(t.muted).child("Lecture seule"))))
      .when(file.views.length > 1, (el) => el.child(segmented("file-view", file.views.map((id) => ({ id, label: "", ...viewLabels[id] })), file.view, t, (view, cx) => file.setView(view, cx)).h(26)))
      .when(isText, (el) => el.child(iconButton("file-quote", "message-square-plus", "Commenter les lignes sélectionnées", t, (cx) => this.quoteSelection(cx), { size: 26, glyph: 14, disabled: file.view !== "source" || file.parts > 1 }))
        .child(toolButton("file-wrap", "text-wrap", "Retour à la ligne", t, (cx) => file.setWrap(!file.wrap, cx), { on: file.wrap, disabled: file.view !== "source" })))
      .child(iconButton("file-tree", "folder-tree", this.treeWanted ? "Masquer l'arborescence" : "Afficher l'arborescence", t, (cx) => { this.treeWanted = !this.treeWanted; cx.notify(); }, { size: 26, glyph: 13, on: this.treeWanted }))
      .child(popover("file-more", iconButton("file-more-button", "ellipsis", "Actions sur le fichier", t, (cx) => { this.menu = isMenuOpen ? null : { id: "file" }; this.readEditors(cx); cx.notify(); }, { size: 26, glyph: 14 }),
        isMenuOpen ? menuSurface("file-more-menu", t, [
          { label: "Ouvrir avec son application", icon: "app-window", disabled: !file.facts, run: (cx) => file.openOutside(cx) },
          { label: "Copier le contenu", icon: "clipboard", disabled: !isText, run: (cx) => cx.write_to_clipboard(file.text) },
          ...this.entryItems({ path: file.path, kind: "file" }).filter((item) => item && item.label !== "Ouvrir"),
        ], close, { width: 240 }) : null, close, { corner: "top_right" }))
      .child(iconButton("file-close", "x", "Fermer le fichier", t, (cx) => this.close(file, cx), { size: 26, glyph: 13 }));
  }

  /** The folders above the file: each opens the list of what it holds, to go to a neighbor. */
  crumbs(file, t) {
    const close = (cx) => { this.menu = null; cx.notify(); };
    const outside = file.path.startsWith("/") ? [div().min_w(0).truncate().text_color(t.faint).child(file.path.split("/").slice(0, -1).join(" / "))] : [];
    return [...outside, ...crumbsOf(file.path, baseName(this.folder)).flatMap(({ name, path }, index) => {
      const isOpen = this.menu?.id === "crumb" && this.menu.at === index;
      const open = (cx) => {
        this.menu = isOpen ? null : { id: "crumb", at: index, path };
        if (!isOpen && !this.listed.has(path)) this.list(path, cx);
        cx.notify();
      };
      const face = div().id(`crumb-${index}`).max_w(130).truncate().px(3).rounded(RADIUS.sm).text_color(isOpen ? t.foreground : t.faint).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_event, cx) => { cx.stop_propagation(); open(cx); }).child(name);
      return [popover(`crumb-menu-${index}`, face, isOpen ? menuSurface(`crumb-items-${index}`, t, this.crumbItems(file), close, { width: 250, tallest: 380 }) : null, close), div().flex_none().text_color(t.faint).child("/")];
    })];
  }

  crumbItems(file) {
    const { path } = this.menu;
    const goTo = (path) => (cx) => { this.menu = { ...this.menu, path }; if (!this.listed.has(path)) this.list(path, cx); cx.notify(); };
    const entries = this.listed.get(path);
    const above = path === "" ? null : { label: path.split("/").at(-1), icon: "chevron-left", staysOpen: true, run: goTo(path.split("/").slice(0, -1).join("/")) };
    return [above, ...(above ? ["separator"] : []),
      ...(entries ? entries.map((entry) => ({ label: entry.name, icon: entry.kind === "directory" ? "folder" : glyphOf(entry.name), checked: entry.path === file.path, ...(entry.kind === "directory" ? { staysOpen: true, run: goTo(entry.path) } : { run: (cx) => this.show(entry.path, null, cx) }) })) : [{ label: "Lecture…", disabled: true, run: () => {} }])];
  }

  conflictNotice(file, t) {
    const isGone = file.conflict.text === null;
    return notice("file-conflict", isGone ? "Ce fichier n'existe plus sur le disque, et ce que tu as écrit n'est pas enregistré." : "Ce fichier a changé sur le disque pendant que tu l'écrivais. Quelle version garder ?", "warning", t, {
      action: h_flex().gap(6).flex_none()
        .when(!isGone, (el) => el.child(button("conflict-disk", "Celle du disque", "outline", t, (cx) => file.takeDisk(cx), { height: 24 })))
        .child(button("conflict-mine", "La mienne", "primary", t, (cx) => file.keepMine(cx), { height: 24 })),
    });
  }
}

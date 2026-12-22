// The code tab: every file's diff, line comments kept as a draft, the threads under their lines, and which files
// were read. A file is a head and blocks of lines, each a retained view: typing or folding one never draws the
// others again, and no single one is long to describe.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Scrollbar } from "gpui-base";
import { notify } from "herdr";
import { randomUUID } from "crypto";
import { badge, button, emptyState, iconButton, notice, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { diffStat } from "../ui/diff.js";
import { baseName, plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { CODE_LINE, RADIUS, TEXT, monoFont, tokens } from "../ui/tokens.js";
import { SearchMenu, TextEditor, foldedText, since, uiFont } from "./pull-requests-parts.js";
import { codeFont } from "./settings-preferences.js";
import { lineAnchor, patchFiles } from "./pull-requests-patch.js";
import { lineRange } from "./pull-requests-review.js";
import { reviewThreadCard } from "./pull-requests-threads.js";

/** Lines drawn at first over the whole diff, then by file. */
const LINES_OPENED = 900;
const FILE_LINES_STEP = 400;
const CHANGE_MARKS = { added: ["N", "added"], modified: ["M", "info"], removed: ["S", "removed"], renamed: ["R", "warning"] };
/** Lines in one retained block: a view that describes about 350 lines at once is cut off by Herdr (« interrupted »). */
const BLOCK_LINES = 80;
const FILES_LISTED = 80;
const WITHHELD = { binary: "Fichier binaire.", "too-large": "Ce fichier est trop gros pour être affiché ici." };

/** Whether a comment at `place` goes under that line of the diff. */
const isAt = (line, place) => line.kind === "line" && (place.side === "old" ? line.sign !== "+" && line.old === place.line : line.sign !== "-" && line.new === place.line);

/** Which files start open: read ones stay closed, then as many as the first budget of lines holds. */
export function filesOpenedAtFirst(files, isViewed) {
  let left = LINES_OPENED;
  return new Set(files.filter((file) => {
    if (isViewed(file) || file.patch === null) return false;
    const count = (file.added ?? 0) + (file.removed ?? 0);
    if (count > left && left < LINES_OPENED) return false;
    left -= Math.min(count, FILE_LINES_STEP);
    return left > 0;
  }).map(({ path }) => path));
}

/** A file's first line: its name, what changed, whether it was read. `props`: { row, tab }, a row of the CodeTab. */
class FileHead extends View {
  init(props) { this.given = props; }
  update(props) { this.given = props; }

  render() {
    const t = tokens();
    const { row: { file }, tab } = this.given;
    const isOpen = tab.opened.has(file.path);
    const [letter, tone] = CHANGE_MARKS[file.change];
    const viewed = tab.viewed.stateOf(file);
    const talks = tab.threadsOn(file.path).filter((thread) => !thread.resolved).length + tab.pendingOn(file.path).length;
    const head = h_flex().id("file-head").w_full().h(36).px(10).gap(8).items_center().rounded_t(RADIUS.lg).border_1().border_color(t.border).bg(t.card).cursor_pointer().when(!isOpen, (el) => el.rounded(RADIUS.lg)).on_click((_event, cx) => tab.flipFile(file, cx))
      .child(icon(isOpen ? "chevron-down" : "chevron-right", 13, t.faint))
      .child(div().flex_none().w(12).text_center().text_size(TEXT.small).font_semibold().text_color(t[tone]).child(letter))
      .child(div().id("file-path").flex_1().min_w(0).truncate().font_family(monoFont()).text_size(TEXT.note).text_color(t.foreground).tooltip(file.previousPath ? `${file.previousPath} → ${file.path}` : file.path).child(file.path))
      .when(talks > 0, (el) => el.child(h_flex().flex_none().gap(3).items_center().text_size(TEXT.note).text_color(t.info).child(icon("message-square", 12)).child(String(talks))))
      .when(viewed === "changed", (el) => el.child(badge("Changé depuis", t.warning)))
      .when(file.added !== null, (el) => el.child(diffStat(file.added, file.removed, t, { size: TEXT.small })))
      .child(iconButton("file-copy", "copy", "Copier le chemin", t, (cx) => cx.write_to_clipboard(file.path), { size: 22, glyph: 12 }))
      .child(h_flex().id("file-viewed").h(22).px(6).gap(5).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.note).text_color(viewed === "viewed" ? t.success : t.muted).hover((s) => s.bg(t.hover)).tooltip(viewed === "viewed" ? "Marquer comme non lu" : "Marquer comme lu")
        .on_click((_event, cx) => { cx.stop_propagation(); tab.flipViewed(file, cx); }).child(icon(viewed === "viewed" ? "circle-check" : "circle", 13)).child("Lu"));
    return div().id(`head-${file.path}`).w_full().flex_none().px(12).pt(10).child(head);
  }
}

/** Some lines of an open file, with the threads and comments under them. `props`: { row, tab, from, to, isLast }. */
class DiffBlock extends View {
  init(props) {
    this.given = props;
    this.editor = null;
    this.open = new Set();
  }

  update(props) {
    if (props.row.file.patch !== this.given.row.file.patch) this.editor = null;
    this.given = props;
  }

  flip(id, cx) {
    if (!this.open.delete(id)) this.open.add(id);
    cx.notify();
  }

  /** A press on a line's number writes a comment there; with Shift it reaches back to the line pressed before. */
  press(line, event, cx) {
    const { row } = this.given;
    const anchor = lineAnchor(line);
    this.write(event.modifiers?.shift ? lineRange(row.pressed, anchor) : anchor, null, cx);
    if (!event.modifiers?.shift) row.pressed = anchor;
  }

  write(place, pending, cx) {
    const { row: { file }, tab } = this.given;
    const where = place.startLine ? `les lignes ${place.startLine} à ${place.line}` : `la ligne ${place.line}`;
    this.editor = { place, id: pending?.id ?? null, text: new TextEditor({
      value: pending?.body ?? "", placeholder: `Commentaire sur ${where}`, rows: 3, saveLabel: pending ? "Mettre à jour" : "Ajouter à la revue",
      save: async (body) => { tab.host.draft.put({ id: pending?.id ?? randomUUID(), path: file.path, ...place, body }); },
      close: (cx) => { this.editor = null; tab.redraw(file.path, cx); tab.host.redraw(cx); },
    }) };
    cx.timer.after(30, () => this.editor?.text.field.focus());
    cx.notify();
  }

  render() {
    const t = tokens();
    const { row, tab, from, to, isLast } = this.given;
    const body = v_flex().w_full().border_l_1().border_r_1().border_color(t.border).bg(t.code).overflow_hidden().font_family(codeFont()).text_size(TEXT.note).line_height(CODE_LINE)
      .when(isLast, (el) => el.border_b_1().rounded_b(RADIUS.lg));
    return div().id(`block-${row.file.path}-${from}`).w_full().flex_none().px(12)
      .child(row.file.patch === null ? body.child(this.withheld(row.file, tab, t)) : body.children(this.lines(row, tab, from, to, t)).when(isLast, (el) => el.children(this.ending(row, tab, t))));
  }

  withheld(file, tab, t) {
    const isReading = tab.readingFiles.has(file.path);
    return h_flex().min_h(48).px(14).gap(10).items_center().font_family(uiFont()).text_size(TEXT.row).text_color(t.muted)
      .child(WITHHELD[file.withheld] ?? "Les changements de ce fichier ne sont pas encore lus.")
      .when(file.withheld === "not-read", (el) => el.child(button("file-read", isReading ? "Lecture…" : "Lire ce fichier", "outline", t, (cx) => tab.readFile(file, cx), { height: 24, disabled: isReading })));
  }

  lines(row, tab, from, to, t) {
    const threads = tab.threadsOn(row.file.path).filter((thread) => thread.line !== null);
    const pending = tab.pendingOn(row.file.path).filter(({ id }) => id !== this.editor?.id);
    const under = (line) => [
      ...threads.filter((thread) => isAt(line, thread)).map((thread) => this.thread(thread, tab, t)),
      ...pending.filter((comment) => isAt(line, comment)).map((comment) => this.pending(comment, tab, t)),
      ...(this.editor && isAt(line, this.editor.place) ? [this.noteFrame(this.editor.text.render("line-editor", t), t)] : []),
    ];
    return row.lines.slice(from, to).flatMap((line, index) => [this.line(line, from + index, row.gutter, tab, t), ...under(line)]);
  }

  /** After the last line shown: the lines left, and the threads no shown line holds. */
  ending(row, tab, t) {
    const left = row.lines.length - row.shown;
    const shown = row.lines.slice(0, row.shown);
    const unplaced = tab.threadsOn(row.file.path).filter((thread) => thread.line === null || !shown.some((line) => isAt(line, thread)));
    return [
      ...(row.lines.length === 0 ? [div().px(14).py(10).text_color(t.muted).child("Aucune ligne n'a changé.")] : []),
      ...(left > 0 ? [h_flex().justify_center().py(6).border_t_1().border_color(t.border).child(button("file-more", `Afficher ${Math.min(FILE_LINES_STEP, left)} lignes de plus sur ${left}`, "ghost", t, (cx) => tab.showMore(row, cx), { height: 24 }))] : []),
      ...unplaced.map((thread) => this.thread(thread, tab, t)),
    ];
  }

  line(line, index, gutter, tab, t) {
    if (line.kind === "hunk") return h_flex().w_full().h(24).px(10).flex_none().items_center().bg(t.accent).text_color(t.faint).child(div().min_w(0).truncate().child(line.text));
    const tint = { "+": t.added, "-": t.removed }[line.sign] ?? null;
    const number = (value) => div().w(gutter).flex_none().pr(6).text_right().child(value === null ? "" : String(value));
    const numbers = h_flex().id(`line-${index}`).flex_none().text_color(withAlpha(tint ?? t.faint, 0.75)).child(number(line.old)).child(number(line.new));
    return h_flex().w_full().min_h(18).flex_none().items_start().when(tint !== null, (el) => el.bg(withAlpha(tint, 0.11)))
      .child(tab.canComment ? numbers.cursor_pointer().hover((s) => s.bg(withAlpha(t.primary, 0.3)).text_color(t.foreground)).on_click((event, cx) => this.press(line, event, cx)) : numbers)
      .child(div().w(14).flex_none().text_center().text_color(tint ?? t.faint).child(line.sign))
      .child(div().flex_1().min_w(0).pr(8).whitespace_normal().text_color(t.foreground).child(line.text === "" ? " " : line.text));
  }

  noteFrame(content, t) {
    return div().w_full().flex_none().px(12).py(8).bg(t.background).border_t_1().border_b_1().border_color(t.borderSoft).font_family(uiFont()).child(content);
  }

  thread(thread, tab, t) {
    return this.noteFrame(reviewThreadCard(thread, t, tab.threadHost, { open: this.open, onFlip: (id, cx) => this.flip(id, cx), withPlace: false }), t);
  }

  pending(comment, tab, t) {
    const place = { line: comment.line, side: comment.side, ...(comment.startLine ? { startLine: comment.startLine } : {}) };
    return this.noteFrame(v_flex().w_full().rounded(RADIUS.lg).border_1().border_color(withAlpha(t.primary, 0.5)).bg(withAlpha(t.primary, 0.06))
      .child(h_flex().px(12).pt(8).gap(6).items_center().text_size(TEXT.note).text_color(t.muted).child(badge("En attente", t.primary)).child(comment.startLine ? `Lignes ${comment.startLine} à ${comment.line}` : `Ligne ${comment.line}`).child(div().flex_1())
        .child(iconButton(`pending-edit-${comment.id}`, "pencil", "Modifier", t, (cx) => this.write(place, comment, cx), { size: 22, glyph: 12 }))
        .child(iconButton(`pending-drop-${comment.id}`, "trash-2", "Retirer", t, (cx) => tab.dropComment(comment, cx), { size: 22, glyph: 12 })))
      .child(div().px(12).pb(10).child(foldedText(`pending-${comment.id}`, comment.body, t, { open: this.open, onFlip: (id, cx) => this.flip(id, cx) }))), t);
  }
}

export class CodeTab {
  /** `host` is the PullRequestDetail: engine, target, detail, activity, draft, viewed, threadHost, redraw(cx). */
  constructor(host) {
    this.host = host;
    this.rows = [];
    this.scroll = ScrollHandle.new();
    this.fileMenu = new SearchMenu({ placeholder: "Chercher un fichier", items: (query) => this.fileItems(query) });
    this.reset();
  }

  reset() {
    this.clear();
    this.commit = null;
    this.diff = null;
    this.problem = null;
    this.reading = false;
    this.menu = null;
  }

  clear() {
    for (const row of this.rows) this.release(row);
    this.rows = [];
    this.opened = new Set();
    this.readingFiles = new Set();
  }

  release(row) {
    row.head.release();
    for (const block of row.blocks) block.release();
  }

  get viewed() { return this.host.viewed; }
  get threadHost() { return this.host.threadHost; }
  /** A commit's own diff numbers other lines than the pull request's: comments go on the whole diff. */
  get canComment() { return this.commit === null && this.host.detail?.can.verdicts.length > 0; }
  threadsOn(path) { return this.commit === null ? (this.host.activity?.threads ?? []).filter((thread) => thread.path === path) : []; }
  pendingOn(path) { return this.commit === null ? this.host.draft.comments.filter((comment) => comment.path === path) : []; }

  read(cx, { refresh = false } = {}) {
    if (this.reading) return;
    const { target } = this.host;
    const { commit } = this;
    this.reading = true;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      let diff = null;
      let problem = null;
      try {
        diff = await this.host.engine.rpc("forge.pull.diff", { ...target, refresh, ...(commit ? { commit } : {}) });
      } catch (error) {
        problem = error.message;
      }
      if (target !== this.host.target || commit !== this.commit) return;
      this.reading = false;
      this.problem = problem;
      if (diff) this.show(diff, cx);
      cx.notify();
    });
  }

  show(diff, cx) {
    if (this.diff === null) this.opened = filesOpenedAtFirst(diff.files, (file) => this.viewed.stateOf(file) === "viewed");
    this.diff = diff;
    const known = new Map(this.rows.map((row) => [row.path, row]));
    const paths = new Set(diff.files.map(({ path }) => path));
    for (const row of this.rows) if (!paths.has(row.path)) this.release(row);
    this.rows = diff.files.map((file) => {
      const row = known.get(file.path) ?? { path: file.path, blocks: [], shown: FILE_LINES_STEP, pressed: null, file: null };
      if (row.file?.patch !== file.patch) {
        row.lines = file.patch ? patchFiles(file.patch)[0]?.lines ?? [] : [];
        const widest = row.lines.reduce((most, line) => Math.max(most, line.old ?? 0, line.new ?? 0), 0);
        row.gutter = 14 + String(widest).length * 7;
      }
      row.file = file;
      if (row.head) row.head.set_props({ row, tab: this });
      else row.head = cx.new(FileHead, { row, tab: this });
      this.arrange(row, cx);
      return row;
    });
  }

  /** The blocks an open file needs now, those it has kept. */
  arrange(row, cx) {
    const shown = Math.min(row.shown, row.lines.length);
    const count = this.opened.has(row.path) ? Math.max(1, Math.ceil(shown / BLOCK_LINES)) : 0;
    for (const block of row.blocks.splice(count)) block.release();
    for (let index = 0; index < count; index += 1) {
      const props = { row, tab: this, from: index * BLOCK_LINES, to: Math.min(shown, (index + 1) * BLOCK_LINES), isLast: index === count - 1 };
      if (row.blocks[index]) row.blocks[index].set_props(props);
      else row.blocks.push(cx.new(DiffBlock, props));
    }
  }

  showMore(row, cx) {
    row.shown += FILE_LINES_STEP;
    this.arrange(row, cx);
    this.host.redraw(cx);
  }

  pick(commit, cx) {
    if (commit === this.commit) return;
    const { menu } = this;
    this.reset();
    this.menu = menu;
    this.commit = commit;
    this.read(cx);
  }

  rowOf(path) { return this.rows.find((row) => row.path === path) ?? null; }

  redrawRow(row, cx) {
    for (const view of [row.head, ...row.blocks]) cx.notify(view);
  }

  redraw(path, cx) {
    const row = this.rowOf(path);
    if (row) this.redrawRow(row, cx);
  }

  redrawAll(cx) {
    for (const row of this.rows) this.redrawRow(row, cx);
  }

  flipFile(file, cx) {
    if (!this.opened.delete(file.path)) this.opened.add(file.path);
    this.arranged(file.path, cx);
  }

  /** A file was opened or closed: its blocks come or go, which is the page's to draw. */
  arranged(path, cx) {
    const row = this.rowOf(path);
    this.arrange(row, cx);
    cx.notify(row.head);
    this.host.redraw(cx);
  }

  flipViewed(file, cx) {
    const kept = this.viewed.flip(file);
    cx.spawn(async (cx) => {
      try { await kept; } catch (error) {
        notify({ title: "GitHub n'a pas gardé la marque", body: error.message, level: "warning" });
        this.redraw(file.path, cx);
      }
    });
    if (this.viewed.stateOf(file) === "viewed") this.opened.delete(file.path);
    else this.opened.add(file.path);
    this.arranged(file.path, cx);
  }

  dropComment(comment, cx) {
    this.host.draft.remove(comment.id);
    this.redraw(comment.path, cx);
    this.host.redraw(cx);
  }

  readFile(file, cx) {
    this.readingFiles.add(file.path);
    this.redraw(file.path, cx);
    const { target } = this.host;
    cx.spawn(async (cx) => {
      let read = null;
      try {
        read = (await this.host.engine.rpc("forge.pull.diff", { ...target, path: file.path, ...(this.commit ? { commit: this.commit } : {}) })).files[0] ?? null;
      } catch (error) {
        this.problem = error.message;
      }
      this.readingFiles.delete(file.path);
      if (target !== this.host.target) return;
      if (read) this.show({ ...this.diff, files: this.diff.files.map((one) => (one.path === file.path ? read : one)) }, cx);
      this.redraw(file.path, cx);
      this.host.redraw(cx);
    });
  }

  /** Brings a file, or the block that holds `place`, to the top: reached from the end, a row stops at the upper edge. */
  reveal(path, cx, place = null) {
    const at = this.rows.findIndex((row) => row.path === path);
    if (at === -1) return;
    this.opened.add(path);
    this.arranged(path, cx);
    const childrenOf = (rows) => rows.reduce((total, row) => total + 1 + row.blocks.length, 0);
    const line = place ? this.rows[at].lines.slice(0, this.rows[at].shown).findIndex((one) => isAt(one, place)) : -1;
    const target = childrenOf(this.rows.slice(0, at)) + (line >= BLOCK_LINES ? 1 + Math.floor(line / BLOCK_LINES) : 0);
    this.scroll.scroll_to_item(childrenOf(this.rows));
    cx.timer.after(40, (cx) => { this.scroll.scroll_to_item(target); cx.notify(); });
  }

  fileItems(query) {
    return this.diff.files.filter(({ path }) => path.toLowerCase().includes(query)).slice(0, FILES_LISTED).map((file) => ({
      label: baseName(file.path), detail: file.path.split("/").slice(0, -1).join("/"), icon: "file", value: file.added === null ? "" : `+${file.added} −${file.removed}`, checked: this.viewed.stateOf(file) === "viewed", run: (cx) => this.reveal(file.path, cx),
    }));
  }

  render(t, width) {
    if (this.diff === null) {
      return this.problem !== null ? emptyState("code-problem", "circle-alert", "Le diff ne se lit pas", this.problem, t, { action: button("code-retry", "Réessayer", "outline", t, (cx) => this.read(cx, { refresh: true })) })
        : v_flex().size_full().p(16).gap(12).children([360, 520, 300, 440, 480].map((size) => skeletonLine(Math.min(size, width - 40), t, 12)));
    }
    return v_flex().size_full()
      .child(this.bar(t))
      .when(this.problem !== null, (el) => el.child(div().px(12).pb(8).child(notice("code-note", this.problem, "warning", t))))
      .child(div().flex_1().min_h(0).w_full().relative()
        .child(v_flex().id("code-files").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll).children(this.rows.flatMap((row) => [row.head, ...row.blocks])).child(div().h(70).w_full().flex_none()))
        .child(Scrollbar.vertical("code-files").absolute().inset_0()));
  }

  bar(t) {
    const { files, hasMoreFiles } = this.diff;
    const commits = this.host.activity?.commits ?? [];
    const read = files.filter((file) => this.viewed.stateOf(file) === "viewed").length;
    const close = (cx) => { this.menu = null; cx.notify(); };
    const open = (menu) => (cx) => { this.menu = this.menu === menu ? null : menu; cx.notify(); };
    const chosen = commits.find((one) => one.sha === this.commit);
    const allOpen = files.every((file) => this.opened.has(file.path));
    return h_flex().w_full().flex_none().px(12).py(8).gap(6).items_center().text_size(TEXT.note).text_color(t.muted)
      .child(popover("code-commits", button("code-commit", chosen ? `${chosen.sha.slice(0, 7)} ${chosen.title}`.slice(0, 42) : "Tous les commits", "outline", t, open("commits"), { icon: "git-commit-horizontal", trailing: "chevron-down", height: 26 }),
        this.menu === "commits" ? menuSurface("code-commit-list", t, [{ label: "Tous les commits", checked: this.commit === null, run: (cx) => this.pick(null, cx) }, ...commits.toReversed().map((one) => ({ label: one.title, detail: `${one.sha.slice(0, 7)} · ${one.author} · ${since(one.at, Date.now())}`, checked: one.sha === this.commit, run: (cx) => this.pick(one.sha, cx) }))], close, { width: 340 }) : null, close))
      .child(this.fileMenu.render("code-tree", button("code-file", `${plural(files.length, "fichier")}${hasMoreFiles ? " et plus" : ""}`, "outline", t, (cx) => this.fileMenu.open(cx), { icon: "folder-tree", trailing: "chevron-down", height: 26 }), t, { width: 380 }))
      .child(div().flex_1())
      .when(files.length > 0, (el) => el.child(`${read} sur ${files.length} ${read > 1 ? "lus" : "lu"}`))
      .child(iconButton("code-fold", allOpen ? "minimize-2" : "maximize-2", allOpen ? "Tout replier" : "Tout déplier", t, (cx) => { this.opened = new Set(allOpen ? [] : files.map(({ path }) => path)); for (const row of this.rows) { this.arrange(row, cx); cx.notify(row.head); } cx.notify(); }, { size: 26, glyph: 13 }));
  }
}

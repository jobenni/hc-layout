// Files that are not one text or one picture, each with its reader. A reader has render(t, width), and if it needs them
// look(cx), called now and then while it is on screen, and release().
//
//   readerOf(facts, cx)   the reader for a file as files.read describes it, or null
//
// Everything is read by the usual programs of a Mac (tar, zipinfo, pdftoppm, pdftotext, ffmpeg, afplay). None is asked
// for a password: a locked file says so and opens in its own application.

import { div, image } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { exec, notify } from "herdr";
import { button, emptyState, iconButton, notice, scrollArea, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { baseName, plural } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { codeBlock, markdown } from "../ui/markdown.js";
import { loadPicture } from "../ui/pictures.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { attachmentKind } from "./composer-model.js";
import { languageOf } from "./diff-syntax.js";
import { PDF_BATCH, archiveEntries, batchOf, bookSpine, chapterText, entriesIn, isLockedZip, literalPattern, packagePath, pagesWith, playingTime } from "./files-kinds-model.js";
import { readableSize } from "./files-model.js";
import { keptPicture, pdfFacts, pdfPages, soundWave } from "./files-pictures.js";
import { followLink } from "./side-links.js";

const ENTRY_MAX = 262144;
const ENTRIES_SHOWN = 500;
const PAGE_GAP = 12;
const PAGE_LABEL = 18;
const LOCKED = "Ce fichier est protégé par un mot de passe, que l'app ne demande pas. Ouvre-le dans son application.";

const loading = (t) => v_flex().p(16).gap(12).children([260, 380, 220, 420, 310].map((width) => skeletonLine(width, t)));
const openOutside = (path, t) => button("open-outside", "Ouvrir avec son application", "outline", t, (cx) => cx.spawn(async () => {
  const opened = await exec("open", [path]);
  if (opened.code !== 0) notify({ title: "Aucune application n'ouvre ce fichier", body: opened.stderr.trim(), level: "error" });
}), { icon: "app-window" });
const locked = (path, t) => emptyState("file-locked", "lock", "Fichier protégé", LOCKED, t, { action: openOutside(path, t) });

/** Reads in the background, then draws again; what went wrong shows in place of the file. */
class Reader {
  constructor(facts) {
    this.path = facts.absolutePath;
    this.version = facts.modifiedAt;
    this.size = facts.size;
    this.problem = null;
    this.isLocked = false;
    this.isReady = false;
  }

  start(cx) {
    this.run(cx, async (cx) => { await this.open(cx); this.isReady = true; });
    return this;
  }

  run(cx, work) {
    cx.spawn(async (cx) => {
      try { await work(cx); } catch (error) { this.problem = error.message; }
      cx.notify();
    });
  }

  render(t, width) {
    if (this.isLocked) return locked(this.path, t);
    if (this.problem !== null) return v_flex().p(12).gap(10).items_start().child(notice("reader-problem", this.problem, "warning", t)).child(openOutside(this.path, t));
    return this.isReady ? this.body(t, width) : loading(t);
  }
}

// ── Archives ──────────────────────────────────────────────────────────────────────────────────────

const inUtf8 = (program, args, options) => exec("/usr/bin/env", ["LC_ALL=en_US.UTF-8", program, ...args], options);
const TAKE_ENTRY = 'LC_ALL=en_US.UTF-8 tar -xOf "$1" -- "$2" 2>/dev/null </dev/null | head -c "$3"';
const entryText = async (archive, path, most = ENTRY_MAX) => (await exec("/bin/sh", ["-c", TAKE_ENTRY, "sh", archive, literalPattern(path), String(most)])).stdout;
const isLocked = async (archive) => /\.(zip|jar|epub)$/i.test(archive) && isLockedZip((await inUtf8("zipinfo", ["-l", archive]).catch(() => ({ stdout: "" }))).stdout);

async function listArchive(archive) {
  const listed = await inUtf8("tar", ["-tvf", archive], { timeout: 60000 });
  if (listed.code !== 0 && listed.stdout.trim() === "") throw new Error("Cette archive ne se lit pas : elle est abîmée, ou d'un format que ce Mac ne connaît pas.");
  return archiveEntries(listed.stdout);
}

class ArchiveReader extends Reader {
  folder = "";
  /** The entry shown: { entry, text } or { entry, picture }, both null while it is read. */
  opened = null;

  async open() {
    [this.isLocked, this.entries] = await Promise.all([isLocked(this.path), listArchive(this.path)]);
  }

  goTo(folder, cx) {
    this.folder = folder;
    this.opened = null;
    cx.notify();
  }

  show(entry, cx) {
    const opened = { entry, text: null, picture: null, isRead: false };
    this.opened = opened;
    cx.notify();
    this.run(cx, async () => {
      if (attachmentKind(entry.name) === "image") opened.picture = await keptPicture(`${this.path}\n${this.version}\n${entry.path}`, (target) => exec("/bin/sh", ["-c", 'LC_ALL=en_US.UTF-8 tar -xOf "$1" -- "$2" 2>/dev/null </dev/null > "$3"', "sh", this.path, literalPattern(entry.path), target]));
      else {
        const text = await entryText(this.path, entry.path);
        opened.text = /\0|\ufffd{3}/.test(text) ? null : text;
      }
      opened.isRead = true;
    });
  }

  body(t) {
    const parts = this.folder === "" ? [] : this.folder.split("/");
    const step = (id, text, onPress) => div().id(id).flex_none().max_w(180).truncate().when(onPress !== null, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => onPress(cx))).when(onPress === null, (el) => el.text_color(t.foreground).font_medium()).child(text);
    const steps = [step("archive-root", baseName(this.path), parts.length === 0 && !this.opened ? null : (cx) => this.goTo("", cx)),
      ...parts.map((part, index) => step(`archive-step-${index}`, part, index === parts.length - 1 && !this.opened ? null : (cx) => this.goTo(parts.slice(0, index + 1).join("/"), cx))),
      ...(this.opened ? [step("archive-entry", this.opened.entry.name, null)] : [])];
    return v_flex().flex_1().min_h(0)
      .child(h_flex().h(34).px(12).gap(6).flex_none().items_center().overflow_hidden().border_b_1().border_color(t.borderSoft).text_size(TEXT.note).text_color(t.muted)
        .child(icon("archive", 13, t.muted)).children(steps.flatMap((one, index) => (index === 0 ? [one] : [icon("chevron-right", 11, t.faint), one]))))
      .child(this.opened ? this.entryView(this.opened, t) : this.list(t));
  }

  list(t) {
    const all = entriesIn(this.entries, this.folder);
    if (all.length === 0) return emptyState("archive-empty", "archive", "Rien dans ce dossier", "", t);
    const files = this.entries.filter(({ kind }) => kind === "file").length;
    return v_flex().flex_1().min_h(0)
      .child(scrollArea("archive-list", v_flex().p(6).gap(1).children(all.slice(0, ENTRIES_SHOWN).map((entry, index) => h_flex().id(`entry-${index}`).h(28).px(8).gap(8).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.row).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_event, cx) => (entry.kind === "directory" ? this.goTo(entry.path, cx) : this.show(entry, cx)))
        .child(icon(entry.kind === "directory" ? "folder" : attachmentKind(entry.name) === "image" ? "file-image" : "file", 14, t.muted)).child(div().flex_1().min_w(0).truncate().child(entry.name))
        .child(div().flex_none().text_size(TEXT.small).text_color(t.faint).child(entry.kind === "directory" ? "" : readableSize(entry.size)))))))
      .child(h_flex().h(28).px(12).flex_none().items_center().border_t_1().border_color(t.borderSoft).text_size(TEXT.small).text_color(t.muted).child(all.length > ENTRIES_SHOWN ? `Les ${ENTRIES_SHOWN} premiers éléments sur ${all.length}` : `${plural(files, "fichier")} dans l'archive, ${readableSize(this.size)}`));
  }

  entryView({ entry, text, picture, isRead }, t) {
    if (!isRead) return loading(t);
    if (picture) return div().flex_1().min_h(0).m(16).relative().child(image(picture).absolute().inset_0().size_full());
    if (text === null) return emptyState("entry-binary", "file", `${entry.name}, ${readableSize(entry.size)}`, "Ce fichier ne s'affiche pas ici : ouvre l'archive pour l'en sortir.", t, { action: openOutside(this.path, t) });
    return scrollArea("archive-text", v_flex().p(12).gap(8)
      .when(entry.size > ENTRY_MAX, (el) => el.child(notice("entry-cut", `Seul le début est affiché : ce fichier fait ${readableSize(entry.size)}.`, "info", t)))
      .child(codeBlock("archive-text-code", text, t, { title: entry.path, language: languageOf(entry.name), tallest: 100000 })));
  }
}

// ── Books ─────────────────────────────────────────────────────────────────────────────────────────

class BookReader extends Reader {
  chapter = 0;
  text = null;

  async open() {
    if (await isLocked(this.path)) { this.isLocked = true; return; }
    const names = (await listArchive(this.path)).map(({ path }) => path);
    if (names.includes("META-INF/encryption.xml") && names.includes("META-INF/rights.xml")) { this.isLocked = true; return; }
    const opf = packagePath(await entryText(this.path, "META-INF/container.xml"));
    if (!opf) throw new Error("Ce livre ne dit pas où est son texte.");
    this.book = bookSpine(await entryText(this.path, opf, 4 * ENTRY_MAX), opf);
    if (this.book.chapters.length === 0) throw new Error("Ce livre n'a pas de texte à lire.");
    await this.read(0);
  }

  async read(chapter) {
    this.chapter = chapter;
    this.text = null;
    const text = chapterText(await entryText(this.path, this.book.chapters[chapter], 4 * ENTRY_MAX));
    if (this.chapter === chapter) this.text = text;
  }

  turn(by, cx) {
    this.run(cx, () => this.read(this.chapter + by));
    cx.notify();
  }

  body(t) {
    const { chapters, title } = this.book;
    return v_flex().flex_1().min_h(0)
      .child(h_flex().h(34).px(10).gap(6).flex_none().items_center().border_b_1().border_color(t.borderSoft).text_size(TEXT.note).text_color(t.muted)
        .child(icon("book-open", 13)).child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(title || baseName(this.path)))
        .child(iconButton("chapter-before", "chevron-left", "Partie précédente", t, (cx) => this.turn(-1, cx), { size: 24, disabled: this.chapter === 0 }))
        .child(`${this.chapter + 1} / ${chapters.length}`)
        .child(iconButton("chapter-after", "chevron-right", "Partie suivante", t, (cx) => this.turn(1, cx), { size: 24, disabled: this.chapter === chapters.length - 1 })))
      .child(this.text === null ? loading(t) : scrollArea(`book-${this.chapter}`, v_flex().px(28).py(20).items_center().child(div().w_full().max_w(640).child(markdown("book-text", this.text || "*Cette partie n'a pas de texte.*", t, { onLink: followLink })))));
  }
}

// ── Sounds ────────────────────────────────────────────────────────────────────────────────────────

const PLAY = 'afplay "$1" >/dev/null 2>&1 & echo $!';

class SoundReader extends Reader {
  /** The player started from here: { pid, since }. */
  playing = null;

  async open() {
    const [told, wave] = await Promise.all([exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", this.path]).catch(() => null), soundWave(this.path, this.version)]);
    this.seconds = Number(told?.stdout.trim()) || null;
    this.wave = wave;
  }

  play(cx) {
    this.run(cx, async (cx) => {
      const started = await exec("/bin/sh", ["-c", PLAY, "sh", this.path]);
      const playing = { pid: started.stdout.trim(), since: Date.now() };
      this.playing = playing;
      cx.notify();
      if (this.seconds === null) return;
      await cx.sleep(this.seconds * 1000 + 300);
      if (this.playing === playing) this.playing = null;
    });
  }

  stop() {
    if (this.playing) exec("kill", [this.playing.pid]);
    this.playing = null;
  }

  look(cx) { if (this.playing) cx.notify(); }
  release() { this.stop(); }

  body(t) {
    const spent = this.playing ? Math.min(this.seconds ?? Infinity, (Date.now() - this.playing.since) / 1000) : 0;
    return v_flex().flex_1().min_h(0).p(20).gap(16).items_center().justify_center()
      .child(this.wave ? div().w_full().max_w(620).h(110).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.card).relative().overflow_hidden().child(image(this.wave).absolute().inset_0().size_full()) : icon("play", 26, t.muted))
      .child(h_flex().gap(12).items_center()
        .child(this.playing ? button("sound-stop", "Arrêter", "outline", t, (cx) => { this.stop(); cx.notify(); }, { icon: "square" }) : button("sound-play", "Écouter", "primary", t, (cx) => this.play(cx), { icon: "play" }))
        .child(div().text_size(TEXT.row).text_color(t.muted).child(`${this.playing ? `${playingTime(spent)} / ` : ""}${this.seconds === null ? "Durée inconnue" : playingTime(this.seconds)} · ${readableSize(this.size)}`)))
      .child(openOutside(this.path, t));
  }
}

// ── PDF ───────────────────────────────────────────────────────────────────────────────────────────

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

class PdfReader extends Reader {
  /** Page, from 1 → its picture. */
  pages = new Map();
  drawing = new Set();
  zoom = 1;
  found = [];
  foundAt = 0;
  width = 400;

  async open(cx) {
    this.scroll = ScrollHandle.new();
    this.facts = await pdfFacts(this.path);
    if (this.facts.isLocked) { this.isLocked = true; return; }
    this.search = InputState.new({ placeholder: "Chercher" });
    this.search.on("submit", (event, cx) => this.find(event?.shift ? -1 : 1, cx));
    this.draw(1, cx);
  }

  get pageWidth() { return Math.max(160, (this.width - 40) * this.zoom); }
  get pageHeight() { return this.pageWidth * this.facts.ratio; }

  draw(page, cx) {
    const { from, to } = batchOf(page, this.facts.pages);
    if (this.drawing.has(from) || this.pages.has(from)) return;
    this.drawing.add(from);
    this.run(cx, async () => {
      (await pdfPages(this.path, this.version, from, to)).forEach((picture, index) => this.pages.set(from + index, picture));
      this.drawing.delete(from);
    });
  }

  /** Draws what the eye reaches, and a little after. */
  look(cx) {
    if (!this.isReady || this.isLocked) return;
    const page = Math.min(this.facts.pages, Math.max(1, Math.floor(this.scroll.offset().y / (this.pageHeight + PAGE_LABEL + PAGE_GAP)) + 1));
    this.draw(page, cx);
    this.draw(Math.min(this.facts.pages, page + Math.ceil(PDF_BATCH / 2)), cx);
  }

  goTo(page, cx) {
    this.scroll.scroll_to_item(page - 1);
    this.draw(page, cx);
    cx.notify();
  }

  zoomBy(step, cx) {
    this.zoom = ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(this.zoom) + step))];
    cx.notify();
  }

  find(by, cx) {
    const query = this.search.value();
    this.run(cx, async (cx) => {
      this.text ??= (await exec("pdftotext", [this.path, "-"], { timeout: 60000 })).stdout;
      if (query !== this.searched) Object.assign(this, { searched: query, found: pagesWith(this.text, query), foundAt: 0 });
      else if (this.found.length > 0) this.foundAt = (this.foundAt + by + this.found.length) % this.found.length;
      if (this.found.length > 0) this.goTo(this.found[this.foundAt], cx);
    });
  }

  body(t, width) {
    this.width = width;
    const { pages, ratio } = this.facts;
    const [pageWidth, pageHeight] = [this.pageWidth, this.pageWidth * ratio];
    const said = !this.searched || this.searched !== this.search.value() ? "" : this.found.length === 0 ? "Aucun résultat" : `${this.foundAt + 1} sur ${this.found.length}, page ${this.found[this.foundAt]}`;
    const page = (number) => v_flex().id(`page-${number}`).flex_none().items_center()
      .child(div().w(pageWidth).h(pageHeight).flex_none().rounded(RADIUS.sm).relative().overflow_hidden().bg("#ffffff").when(this.pages.has(number), (el) => el.child(image(this.pages.get(number)).absolute().inset_0().size_full())))
      .child(div().h(PAGE_LABEL).text_size(TEXT.small).text_color(t.muted).child(`${number} / ${pages}`));
    return v_flex().flex_1().min_h(0)
      .child(h_flex().h(36).px(10).gap(6).flex_none().items_center().border_b_1().border_color(t.borderSoft).text_size(TEXT.note).text_color(t.muted)
        .child(icon("search", 13)).child(div().flex_1().min_w(60).text_color(t.foreground).child(Input.new(this.search))).child(div().flex_none().child(said))
        .child(iconButton("pdf-found-before", "chevron-up", "Résultat précédent (Maj Entrée)", t, (cx) => this.find(-1, cx), { size: 24, disabled: this.found.length === 0 }))
        .child(iconButton("pdf-found-after", "chevron-down", "Résultat suivant (Entrée)", t, (cx) => this.find(1, cx), { size: 24, disabled: this.found.length === 0 }))
        .child(iconButton("pdf-smaller", "minus", "Réduire", t, (cx) => this.zoomBy(-1, cx), { size: 24, disabled: this.zoom === ZOOMS[0] }))
        .child(div().w(42).flex_none().text_center().child(`${Math.round(this.zoom * 100)} %`))
        .child(iconButton("pdf-larger", "plus", "Agrandir", t, (cx) => this.zoomBy(1, cx), { size: 24, disabled: this.zoom === ZOOMS.at(-1) }))
        .when(this.drawing.size > 0, (el) => el.child(spinner(13, t.muted))))
      .child(scrollArea("pdf-pages", v_flex().p(16).gap(PAGE_GAP).when(this.zoom <= 1, (el) => el.items_center()).bg(withAlpha(t.muted, 0.08)).overflow_x_scroll()
        .on_scroll_wheel((_event, cx) => cx.timer.after(60, (cx) => this.look(cx))).children(Array.from({ length: pages }, (_, index) => page(index + 1))), { handle: this.scroll }));
  }
}

const READERS = { pdf: PdfReader, archive: ArchiveReader, audio: SoundReader };

export function readerOf(facts, cx) {
  const Kind = /\.epub$/i.test(facts.path) ? BookReader : READERS[facts.kind] ?? null;
  return Kind ? new Kind(facts).start(cx) : null;
}


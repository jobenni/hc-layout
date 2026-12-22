// One open file: read, edited, saved by itself, and what to do when it changed on the disk meanwhile.

import { EditorState } from "gpui-base";
import { exec, notify } from "herdr";
import { loadPicture } from "../ui/pictures.js";
import { isDark } from "../ui/tokens.js";
import { languageOf } from "./diff-syntax.js";
import { syntaxColors } from "./diff-view.js";
import { columnWidths, parseTable, partsOf, startOfLine, textToSave } from "./files-model.js";
import { NotebookView } from "./files-notebook.js";
import { readPart } from "./files-parts.js";
import { quickLook } from "./files-pictures.js";
import { readerOf } from "./files-readers.js";
import { codeFont, preference } from "./settings-preferences.js";

const SAVE_AFTER_MS = 900;
const EDITOR_LANGUAGES = { javascript: "js", typescript: "js", toml: "yaml", csharp: "cs", python: "py", rust: "rs", ruby: "rb", markdown: "md" };
const CHANGED_ON_DISK = /a changé sur le disque/;

const KIND_VIEWS = { markdown: ["rendered", "source"], table: ["table", "source"], drawing: ["picture", "source"], notebook: ["notebook", "source"], plain: ["source"] };
const textKind = (path) => (/\.(md|mdx|markdown)$/i.test(path) ? "markdown" : /\.(csv|tsv)$/i.test(path) ? "table" : /\.svg$/i.test(path) ? "drawing" : /\.ipynb$/i.test(path) ? "notebook" : "plain");

export class OpenFile {
  constructor(engine, folder, path) {
    Object.assign(this, { engine, folder, path });
    this.facts = null;
    this.problem = null;
    this.editor = null;
    this.saved = "";
    this.revision = null;
    this.saveState = "saved";
    /** { text, revision } of the disk when it no longer is what was read, and something was typed since. */
    this.conflict = null;
    this.views = ["source"];
    this.view = "source";
    this.picture = null;
    /** What shows a file that is neither one text nor one picture (files-readers.js). */
    this.reader = null;
    this.notebook = null;
    /** Which part of a very large text is shown, and of how many. */
    this.part = 0;
    this.parts = 1;
    this.table = null;
    this.wrap = preference("wrapLines");
  }

  get isEditable() { return this.facts?.kind === "text" && this.facts.writable; }
  get text() { return this.editor?.value() ?? this.facts?.text ?? this.facts?.beginning ?? ""; }
  get isDirty() { return this.editor !== null && this.isEditable && textToSave(this.editor.value(), this.saved) !== this.saved; }

  async open(cx, line = null) {
    try {
      this.take(await this.engine.rpc("files.read", { folder: this.folder, path: this.path }), cx);
      if (line !== null) this.goToLine(line, cx);
    } catch (error) {
      this.problem = error.message;
    }
    cx.notify();
  }

  take(facts, cx) {
    this.facts = facts;
    this.problem = null;
    const text = facts.kind === "text" ? facts.text : facts.kind === "largeText" ? facts.beginning : null;
    this.parts = facts.kind === "largeText" ? partsOf(facts.size) : 1;
    if (this.parts > 1) this.turnTo(Math.min(this.part, this.parts - 1), cx);
    if (text === null) return this.preview(cx);
    this.saved = text;
    this.revision = facts.revision ?? null;
    const named = facts.kind === "text" ? textKind(this.path) : "plain";
    this.notebook = named === "notebook" ? NotebookView.of(text, cx) : null;
    const kind = named === "notebook" && this.notebook === null ? "plain" : named;
    if (!KIND_VIEWS[kind].includes(this.view) || this.editor === null) this.view = KIND_VIEWS[kind][0];
    this.views = KIND_VIEWS[kind];
    this.tabulate();
    if (kind === "drawing") this.preview(cx);
    if (this.editor) this.editor.set_value(text);
    else this.createEditor(text);
  }

  createEditor(text) {
    const colors = syntaxColors();
    const language = languageOf(this.path);
    this.isEditorDark = isDark();
    this.editor = EditorState.new({
      language: EDITOR_LANGUAGES[language] ?? language ?? "txt", value: text, readonly: !this.isEditable, soft_wrap: this.wrap, font_family: codeFont(), font_size: 12,
      syntax: { ...colors, constant: colors.number, boolean: colors.number, operator: colors.comment, punctuation: colors.comment, heading: colors.keyword, strong: colors.keyword, link: colors.function },
    });
    this.editor.on("change", (_event, cx) => this.edited(cx));
  }

  /** The editor keeps the colors it was made with: made again when the appearance changes. */
  followAppearance() {
    if (this.editor === null || this.isEditorDark === isDark()) return;
    const text = this.editor.value();
    this.editor.release();
    this.createEditor(text);
  }

  tabulate() {
    if (textKind(this.path) !== "table") return;
    const rows = parseTable(this.text);
    this.table = { rows, widths: columnWidths(rows) };
  }

  /** Another part of a very large text; the last one asked wins. */
  turnTo(part, cx) {
    this.part = part;
    cx.spawn(async (cx) => {
      const text = await readPart(this.facts.absolutePath, part);
      if (this.part !== part || this.editor === null) return;
      this.saved = text;
      this.editor.set_value(text);
      cx.notify();
    });
  }

  setView(view, cx) {
    this.view = view;
    this.tabulate();
    cx.notify();
  }

  setWrap(wrap, cx) {
    this.wrap = wrap;
    this.editor?.set_soft_wrap(wrap);
    cx.notify();
  }

  goToLine(line, cx) {
    if (this.editor === null) return;
    this.view = "source";
    const at = startOfLine(this.editor.value(), line);
    // The editor scrolls to its cursor once it is drawn.
    cx.timer.after(60, (cx) => { this.editor?.focus(); this.editor?.set_selected_range({ start: at, end: at }); cx.notify(); });
  }

  // ── Saving ──────────────────────────────────────────────────────────────────────────────────

  edited(cx) {
    if (!this.isDirty) return;
    const wasSaved = this.saveState === "saved";
    this.saveState = "waiting";
    const typed = this.editor.value();
    cx.timer.after(SAVE_AFTER_MS, (cx) => { if (this.editor?.value() === typed) this.save(cx); });
    if (wasSaved) cx.notify();
  }

  save(cx) {
    if (this.saveState === "saving" || this.conflict || !this.isDirty) return;
    this.write(this.revision, cx);
  }

  write(revision, cx) {
    const text = textToSave(this.editor.value(), this.saved);
    this.saveState = "saving";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        ({ revision: this.revision } = await this.engine.rpc("files.write", { folder: this.folder, path: this.path, text, revision }));
        this.saved = text;
        this.conflict = null;
        this.saveState = "saved";
      } catch (error) {
        this.saveState = "failed";
        if (CHANGED_ON_DISK.test(error.message)) await this.findConflict();
        else notify({ title: "Le fichier n'est pas enregistré", body: error.message, level: "error" });
      }
      if (this.saveState === "saved" && this.isDirty) this.edited(cx);
      cx.notify();
    });
  }

  async findConflict() {
    const disk = await this.engine.rpc("files.read", { folder: this.folder, path: this.path }).catch(() => null);
    this.conflict = { text: disk?.text ?? null, revision: disk?.revision ?? null };
  }

  keepMine(cx) {
    const { revision } = this.conflict;
    this.conflict = null;
    this.write(revision, cx);
  }

  takeDisk(cx) {
    const { text, revision } = this.conflict;
    this.conflict = null;
    this.saveState = "saved";
    if (text !== null) {
      this.saved = text;
      this.revision = revision;
      this.editor.set_value(text);
    }
    cx.notify();
  }

  /** The folder moved: shows what is on the disk, unless something typed here is not saved. */
  async reread(cx) {
    if (this.saveState === "saving" || this.conflict) return;
    const facts = await this.engine.rpc("files.read", { folder: this.folder, path: this.path }).catch((error) => { this.problem = error.message; return null; });
    if (facts === null) return cx.notify();
    if (this.facts && facts.modifiedAt === this.facts.modifiedAt && facts.size === this.facts.size && this.problem === null) return;
    if (facts.kind === "text" && facts.revision === this.revision) { this.facts = facts; this.problem = null; return cx.notify(); }
    if (this.isDirty && facts.kind === "text") this.conflict = { text: facts.text, revision: facts.revision };
    else this.take(facts, cx);
    cx.notify();
  }

  // ── What is no text ─────────────────────────────────────────────────────────────────────────

  preview(cx) {
    const { absolutePath, kind, modifiedAt } = this.facts;
    this.reader?.release?.();
    this.reader = kind === "text" ? null : readerOf(this.facts, cx);
    if (this.reader) return;
    cx.spawn(async (cx) => {
      this.picture = kind === "image" ? await loadPicture(absolutePath) : null;
      this.picture ??= await quickLook(absolutePath, modifiedAt);
      this.isPreviewed = true;
      cx.notify();
    });
  }

  openOutside(cx) {
    cx.spawn(async () => {
      const opened = await exec("open", [this.facts.absolutePath]);
      if (opened.code !== 0) notify({ title: "Aucune application n'ouvre ce fichier", body: opened.stderr.trim(), level: "error" });
    });
  }

  close(cx) {
    if (this.isDirty && !this.conflict) this.save(cx);
    this.reader?.release?.();
    this.editor?.release();
    this.editor = null;
  }
}

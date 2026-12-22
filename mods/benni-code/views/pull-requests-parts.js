// Pieces the pull request and issue pages share: people, labels, sections, comments, text editors, pickers.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, TextareaState } from "gpui-base";
import { notify, settings } from "herdr";
import { openNewThread } from "../client-navigation.js";
import { button, iconButton } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { ago } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { markdown } from "../ui/markdown.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { areaFrame } from "./git-dialogs-parts.js";
import { monogram } from "./sidebar-model.js";
import { followLink } from "./side-links.js";

const COMMENT_LINES_FOLDED = 24;
/** A description is what the page is for: only a huge one is cut, for the time a render may take. */
export const DESCRIPTION_LINES = 250;

/** The interface's face, for text written inside code. */
export const uiFont = () => String(settings().ui_font ?? "Geist");

/** Opens the new thread screen on `project` with `draft` in the composer: nothing is sent. */
export const startThread = (project, draft) => openNewThread(project, { draft });

/** « à l'instant », « il y a 5 min ». */
export function since(iso, now) {
  const text = ago(iso, now);
  return text.startsWith("à") ? text : `il y a ${text}`;
}

export const personName = (person) => person?.name || person?.login || "Compte supprimé";

export function avatar(person, t, size = 16) {
  const name = personName(person);
  const mark = monogram(name);
  return h_flex().size(size).flex_none().items_center().justify_center().rounded_full().bg(withAlpha(mark.color, 0.25)).text_color(mark.color).text_size(Math.round(size * 0.56)).font_bold()
    .child(person?.kind === "bot" ? icon("bot", Math.round(size * 0.7)) : person?.kind === "team" ? icon("users", Math.round(size * 0.65)) : mark.letter);
}

export const personLabel = (person, t, size = 16) => h_flex().min_w(0).gap(5).items_center().child(avatar(person, t, size)).child(div().min_w(0).truncate().child(personName(person)));

/** A label in its own color; GitHub's come without « # ». */
export function labelChip(label, t) {
  const color = /^#?[0-9a-f]{6}$/i.test(label.color ?? "") ? `#${label.color.replace("#", "")}` : null;
  return h_flex().h(18).max_w(180).px(6).gap(4).flex_none().items_center().rounded_full().border_1().border_color(color ? withAlpha(color, 0.45) : t.border).bg(color ? withAlpha(color, 0.14) : t.accent)
    .text_size(TEXT.small).text_color(t.muted)
    .when(color !== null, (el) => el.child(div().size(6).flex_none().rounded_full().bg(color)))
    .child(div().min_w(0).truncate().child(label.name));
}

export const markIcon = (mark, t, size = 14) => icon(mark.icon, size, t[mark.tone]);
export const markWord = (mark, t) => h_flex().min_w(0).gap(4).items_center().text_color(t[mark.tone]).child(icon(mark.icon, 12)).child(div().min_w(0).truncate().child(mark.label));

/** « Relecteurs   … »: an icon, a name, then what it holds. */
export const factLine = (glyph, name, t) => {
  const values = h_flex().flex_1().min_w(0).gap(5).items_center().flex_wrap();
  return { values, line: () => h_flex().w_full().min_h(26).gap(10).items_start().text_size(TEXT.row)
    .child(h_flex().w(118).h(24).flex_none().gap(7).items_center().text_color(t.muted).child(icon(glyph, 14)).child(name)).child(values) };
};

/** A part of a detail that folds. `folded` is a Set of the ids closed by the person. */
export function foldingSection(id, title, t, { folded, onFlip, actions = null, extra = null }) {
  const open = !folded.has(id);
  return { open, head: h_flex().id(`fold-${id}`).w_full().h(36).flex_none().px(16).gap(6).items_center().cursor_pointer().on_click((_event, cx) => onFlip(id, cx))
    .child(icon(open ? "chevron-down" : "chevron-right", 13, t.faint))
    .child(div().text_size(TEXT.row).font_semibold().text_color(t.foreground).child(title))
    .when(extra !== null, (el) => el.child(div().text_size(TEXT.note).text_color(t.faint).child(extra)))
    .child(div().flex_1())
    .when(actions !== null, (el) => el.child(actions)) };
}

/** HTML comments, which templates leave, are not for the reader. */
export const readable = (body) => body.replace(/<!--[\s\S]*?-->/g, "").trim();

/** A Markdown text, cut when long. `open` is a Set of the ids shown whole. */
export function foldedText(id, body, t, { open, onFlip, longest = COMMENT_LINES_FOLDED }) {
  const text = readable(body);
  const lines = text.split("\n");
  const long = lines.length > longest && !open.has(id);
  return v_flex().w_full().min_w(0).gap(6)
    .child(markdown(id, long ? `${lines.slice(0, longest).join("\n")}\n\n…` : text, t, { onLink: followLink }))
    .when(lines.length > longest, (el) => el.child(h_flex().child(button(`${id}-more`, long ? "Afficher la suite" : "Réduire", "ghost", t, (cx) => onFlip(id, cx), { height: 24 }))));
}

/** One comment in its frame: who, when, `right` at the end of the head, the text and what follows it. */
export function commentCard(id, { author, at, note = null, url = null }, t, now, { right = [], body = null, below = [] }) {
  return v_flex().id(id).w_full().min_w(0).flex_none().rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.background).overflow_hidden()
    .child(h_flex().w_full().min_h(36).px(12).py(5).gap(8).items_center().bg(withAlpha(t.muted, 0.07)).text_size(TEXT.note).text_color(t.muted)
      .child(div().min_w(0).text_color(t.foreground).font_medium().child(personLabel(author, t, 18)))
      .when(note !== null, (el) => el.child(note))
      .child(div().id(`${id}-at`).flex_none().when(url !== null, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Ouvrir sur la forge").on_click((_event, cx) => cx.open_url(url))).child(since(at, now)))
      .child(div().flex_1()).children(right))
    .when(body !== null, (el) => el.child(div().w_full().px(12).py(10).child(body)))
    .children(below);
}

/** Text being written in place: one at a time by screen. `save(text, cx)` gives a promise; done, it closes. */
export class TextEditor {
  constructor({ value = "", placeholder = "", rows = 4, tallest = 16, saveLabel = "Enregistrer", mayBeEmpty = false, save, close }) {
    Object.assign(this, { saveLabel, mayBeEmpty, save, close });
    this.saving = false;
    this.field = TextareaState.new({ value, placeholder, rows });
    this.field.set_auto_grow(rows, tallest);
    this.wasEmpty = value.trim() === "";
    this.field.on("change", (_event, cx) => {
      const isEmpty = this.field.value().trim() === "";
      if (isEmpty === this.wasEmpty) return;
      this.wasEmpty = isEmpty;
      cx.notify();
    });
  }

  submit(cx) {
    const text = this.field.value();
    if (this.saving || (!this.mayBeEmpty && !text.trim())) return;
    this.saving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.save(text, cx);
        this.close(cx);
      } catch (error) {
        notify({ title: "Le texte n'est pas parti", body: error.message, level: "error" });
      }
      this.saving = false;
      cx.notify();
    });
  }

  render(id, t) {
    return v_flex().id(id).w_full().gap(8).on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .child(areaFrame(`${id}-area`, this.field, t))
      .child(h_flex().gap(8).justify_end()
        .child(button(`${id}-cancel`, "Annuler", "ghost", t, (cx) => { this.close(cx); cx.notify(); }, { height: 24, disabled: this.saving }))
        .child(button(`${id}-save`, this.saving ? "Envoi…" : this.saveLabel, "primary", t, (cx) => this.submit(cx), { height: 24, disabled: this.saving || (!this.mayBeEmpty && this.wasEmpty) })));
  }
}

/**
 * A menu with a search field: people, labels, projects. `items(query)` gives menu items; `asked(query, cx)`, when
 * given, is told of each new text, to ask the forge.
 */
export class SearchMenu {
  constructor({ placeholder, items, asked = () => {} }) {
    Object.assign(this, { items, asked });
    this.query = InputState.new({ placeholder });
    this.query.on("change", (_event, cx) => { this.asked(this.query.value(), cx); cx.notify(); });
    this.isOpen = false;
  }

  open(cx) {
    this.isOpen = true;
    this.query.set_value("");
    this.asked("", cx);
    cx.timer.after(30, () => { if (this.isOpen) this.query.focus(); });
    cx.notify();
  }

  close(cx) {
    this.isOpen = false;
    cx.notify();
  }

  content(id, t, { width = 280, onClose = (cx) => this.close(cx) } = {}) {
    const found = this.items(this.query.value().trim().toLowerCase());
    return v_flex().w(width).gap(4)
      .child(h_flex().h(34).px(10).gap(8).items_center().rounded(RADIUS.lg).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg().text_size(TEXT.row).text_color(t.foreground)
        .child(icon("search", 14, t.muted)).child(div().flex_1().child(Input.new(this.query))))
      .child(menuSurface(`${id}-list`, t, found.length > 0 ? found : [{ label: "Rien ne correspond", disabled: true, run: () => {} }], onClose, { width, tallest: 340 }));
  }

  render(id, trigger, t, { corner = "top_left", width = 280 } = {}) {
    return popover(id, trigger, this.isOpen ? this.content(id, t, { width }) : null, (cx) => this.close(cx), { corner });
  }
}

export const editButton = (id, hint, t, onPress) => iconButton(id, "pencil", hint, t, onPress, { size: 24, glyph: 13 });

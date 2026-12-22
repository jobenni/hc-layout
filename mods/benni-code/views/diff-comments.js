// Comments on lines, gathered before they go to the message: the box to write one, and the bar that lists them.
// Kept per thread, so changing tab or thread loses nothing.

import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState } from "gpui-base";
import { button, chip } from "../ui/controls.js";
import { baseName, plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { withoutSubmitBreak } from "./composer-model.js";
import { quoteInComposer, rangeLabel } from "./diff-quotes.js";

const KEPT_KEY = "comments:";

export class LineComments {
  /** `threadOf()` names the thread the comments belong to. */
  constructor(threadOf) {
    this.threadOf = threadOf;
    this.quote = null;
    this.field = null;
    this.load();
  }

  load() {
    this.thread = this.threadOf() ?? "new";
    this.gathered = JSON.parse(localStorage.getItem(KEPT_KEY + this.thread) ?? "[]");
    this.quote = null;
  }

  keep() {
    if (this.gathered.length === 0) localStorage.removeItem(KEPT_KEY + this.thread);
    else localStorage.setItem(KEPT_KEY + this.thread, JSON.stringify(this.gathered));
  }

  /** `quote`: { path, start, end, side, code, lineIds, isDiff }. The lines are chosen: asks what to say of them. */
  choose(quote, cx) {
    if (this.field === null) {
      this.field = TextareaState.new({ placeholder: "Un commentaire pour Claude (Entrée pour l'ajouter)", rows: 2 });
      this.field.set_auto_grow(2, 6);
      this.typed = "";
      this.field.on("change", () => { this.before = this.typed; this.typed = this.field.value(); });
      this.field.on("submit", (event, cx) => { if (!event?.shift) this.add(cx, withoutSubmitBreak(this.before ?? "", this.field.value())); });
    }
    this.quote = quote;
    cx.notify();
  }

  startWriting() {
    this.field?.focus();
  }

  drop(cx) {
    this.quote = null;
    this.write("");
    cx.notify();
  }

  write(text) {
    this.field?.set_value(text);
    this.before = text;
    this.typed = text;
  }

  add(cx, comment = this.field.value()) {
    if (this.quote === null) return;
    this.gathered = [...this.gathered, { ...this.quote, comment: comment.trim() }];
    this.keep();
    this.drop(cx);
  }

  send(cx) {
    quoteInComposer(this.gathered);
    this.gathered = [];
    this.keep();
    cx.notify();
  }

  /** The lines of `path` that carry a comment or are being chosen. */
  markedLines(path) {
    return new Set([...this.gathered, ...(this.quote ? [this.quote] : [])].filter((quote) => quote.path === path).flatMap((quote) => quote.lineIds ?? []));
  }

  /** The box and the bar, or null when there is nothing to say. */
  render(t) {
    if (this.quote === null && this.gathered.length === 0) return null;
    return v_flex().id("comments").w_full().flex_none().p(8).gap(8).border_t_1().border_color(t.border).bg(t.background)
      .when(this.quote !== null, (el) => el.child(this.box(t)))
      .when(this.gathered.length > 0, (el) => el.child(this.bar(t)));
  }

  box(t) {
    const { path, code } = this.quote;
    return v_flex().id("comment-box").w_full().rounded(RADIUS.xl).border_1().border_color(t.borderStrong).bg(t.card)
      .child(h_flex().px(12).pt(9).gap(6).items_center().text_size(TEXT.note).text_color(t.muted).child(icon("message-square-plus", 13))
        .child(div().min_w(0).truncate().child(baseName(path))).child(div().flex_none().child(rangeLabel(this.quote))))
      .child(div().id("comment-text").px(12).pt(6).pb(4).text_size(TEXT.row).cursor_text().on_click(() => this.startWriting()).child(Textarea.new(this.field)))
      .child(h_flex().px(8).pb(8).gap(6).items_center()
        .child(button("comment-copy", "Copier", "ghost", t, (cx) => { cx.write_to_clipboard(code); this.drop(cx); }, { height: 24, icon: "copy" }))
        .child(div().flex_1())
        .child(button("comment-cancel", "Annuler", "ghost", t, (cx) => this.drop(cx), { height: 24 }))
        .child(button("comment-add", "Commenter", "primary", t, (cx) => this.add(cx), { height: 24 })));
  }

  bar(t) {
    return h_flex().w_full().gap(8).items_center()
      .child(h_flex().flex_1().min_w(0).gap(4).flex_wrap().children(this.gathered.map((quote, index) => chip(`comment-${index}`, `${baseName(quote.path)} ${rangeLabel(quote)}`, t, {
        icon: "message-square", onRemove: (cx) => { this.gathered = this.gathered.filter((_one, at) => at !== index); this.keep(); cx.notify(); },
      }).tooltip(quote.comment || "Lignes citées sans commentaire"))))
      .child(button("comments-send", `Ajouter au message (${this.gathered.length})`, "outline", t, (cx) => this.send(cx), { height: 24, icon: "corner-down-right", hint: `${plural(this.gathered.length, "commentaire")} pour Claude` }));
  }
}

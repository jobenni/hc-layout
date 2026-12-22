// Reactions under a comment, and changing one's own comment: the same on pull requests and issues.
//
//   this.talk = new CommentActions({ react(comment, reaction, on), edit(comment, body), redraw(cx) });
//   talk.reactions(id, comment, reactions, t)     the counts and the menu to add one; `comment` null is the item itself
//   talk.editButton(comment, t)                   a list, empty when this account may not change it
//   talk.body(comment, drawn, t)                  `drawn()`, or the editor while that comment is being changed

import { h_flex } from "gpui-base";
import { notify } from "herdr";
import { iconButton } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { popover, surface } from "../ui/menu.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { TextEditor, editButton } from "./pull-requests-parts.js";

const REACTIONS = [
  { name: "+1", sign: "👍", word: "J'approuve" }, { name: "-1", sign: "👎", word: "Je désapprouve" }, { name: "laugh", sign: "😄", word: "Rire" }, { name: "hooray", sign: "🎉", word: "Bravo" },
  { name: "confused", sign: "😕", word: "Perplexe" }, { name: "heart", sign: "❤️", word: "J'adore" }, { name: "rocket", sign: "🚀", word: "Fusée" }, { name: "eyes", sign: "👀", word: "Je regarde" },
];
/** What Azure DevOps has. */
const LIKE_ONLY = ["+1"];

export class CommentActions {
  constructor({ react, edit, redraw = (cx) => cx.notify() }) {
    Object.assign(this, { react, edit, redraw });
    this.reset();
  }

  reset() {
    this.picking = null;
    this.editing = null;
    this.sending = null;
  }

  flip(key, comment, reaction, on, cx) {
    if (this.sending !== null) return;
    this.sending = key;
    this.picking = null;
    this.redraw(cx);
    cx.spawn(async (cx) => {
      await this.react(comment, reaction, on).catch((error) => notify({ title: "La réaction n'est pas partie", body: error.message, level: "error" }));
      this.sending = null;
      this.redraw(cx);
    });
  }

  reactions(id, comment, reactions, t, { host = "github", canReact = true } = {}) {
    const offered = REACTIONS.filter(({ name }) => host === "github" || LIKE_ONLY.includes(name));
    const key = `react-${id}`;
    const close = (cx) => { this.picking = null; this.redraw(cx); };
    const picker = surface(`${key}-list`, t).flex_row().gap(2).children(offered.map(({ name, sign, word }) => h_flex().id(`${key}-${name}`).size(30).items_center().justify_center().rounded(RADIUS.md).cursor_pointer().tooltip(word).hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => { cx.stop_propagation(); this.flip(key, comment, name, !reactions.some((one) => one.name === name && one.mine), cx); }).child(sign)));
    return h_flex().w_full().gap(4).flex_wrap().items_center()
      .children(reactions.map(({ name, count, mine }) => {
        const { sign, word } = REACTIONS.find((one) => one.name === name);
        return h_flex().id(`${key}-has-${name}`).h(22).px(7).gap(5).items_center().rounded_full().border_1().border_color(mine ? withAlpha(t.primary, 0.6) : t.border).bg(mine ? withAlpha(t.primary, 0.16) : t.accent).text_size(TEXT.note).tooltip(word)
          .when(canReact, (el) => el.cursor_pointer().hover((s) => s.border_color(t.borderStrong)).on_click((_event, cx) => { cx.stop_propagation(); this.flip(key, comment, name, !mine, cx); }))
          .child(sign).child(String(count));
      }))
      .when(canReact, (el) => el.child(popover(`${key}-menu`, iconButton(key, "plus", "Réagir", t, (cx) => { this.picking = this.picking === key ? null : key; this.redraw(cx); }, { size: 22, glyph: 12, disabled: this.sending === key }), this.picking === key ? picker : null, close)));
  }

  editButton(comment, t) {
    if (!comment.canEdit || this.editing?.id === comment.id) return [];
    return [editButton(`edit-comment-${comment.id}`, "Modifier ce commentaire", t, (cx) => {
      const text = new TextEditor({ value: comment.body, rows: 4, tallest: 20, save: (body) => this.edit(comment.id, body), close: (cx) => { this.editing = null; this.redraw(cx); } });
      this.editing = { id: comment.id, text };
      cx.timer.after(30, () => text.field.focus());
      this.redraw(cx);
    })];
  }

  body(comment, drawn, t) {
    return this.editing?.id === comment.id ? this.editing.text.render(`edit-text-${comment.id}`, t) : drawn();
  }
}

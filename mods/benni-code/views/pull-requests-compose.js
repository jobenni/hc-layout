// The floating composer of a pull request or an issue: a comment, or the review with its pending line comments.

import { div } from "gpui-kit";
import { h_flex, v_flex, TextareaState } from "gpui-base";
import { notify } from "herdr";
import { button, iconButton, segmented } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { areaFrame } from "./git-dialogs-parts.js";
import { VERDICT_MARKS } from "./pull-requests-model.js";

const WIDTH = 440;
const VERDICT_KINDS = { approve: "primary", "request-changes": "danger" };

export class ConversationComposer {
  /**
   * `host`: canComment(), verdicts(), draft() → the ReviewDraft or null, sendComment(body), sendReview(verdict, cx),
   * openComment(comment, cx) to show a pending comment in the diff, dropComment(comment, cx), discard(cx).
   */
  constructor(host) {
    this.host = host;
    this.isOpen = false;
    this.mode = "comment";
    this.sending = null;
    this.comment = TextareaState.new({ placeholder: "Écris un commentaire, en Markdown", rows: 5 });
    this.review = TextareaState.new({ placeholder: "Résumé de la revue (facultatif pour approuver)", rows: 5 });
    for (const field of [this.comment, this.review]) field.set_auto_grow(5, 12);
    this.review.on("change", (_event, cx) => { this.host.draft()?.write(this.review.value()); cx.notify(); });
    this.comment.on("change", (_event, cx) => cx.notify());
  }

  /** Another pull request or issue: its own draft. */
  reset() {
    this.isOpen = false;
    this.sending = null;
    this.comment.set_value("");
    this.review.set_value(this.host.draft()?.body ?? "");
  }

  open(cx, mode = null) {
    const draft = this.host.draft();
    this.mode = mode ?? (draft?.started || !this.host.canComment() ? "review" : "comment");
    this.isOpen = true;
    cx.notify();
    cx.timer.after(30, () => { if (this.isOpen) (this.mode === "review" ? this.review : this.comment).focus(); });
  }

  send(cx, name, work, field) {
    if (this.sending) return;
    this.sending = name;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await work(cx);
        field.set_value("");
        this.isOpen = false;
      } catch (error) {
        notify({ title: name === "comment" ? "Le commentaire n'est pas parti" : "La revue n'est pas partie", body: error.message, level: "error" });
      }
      this.sending = null;
      cx.notify();
    });
  }

  sendComment(cx) {
    const body = this.comment.value().trim();
    if (body) this.send(cx, "comment", () => this.host.sendComment(body), this.comment);
  }

  sendReview(cx, verdict) {
    this.send(cx, verdict, (cx) => this.host.sendReview(verdict, cx), this.review);
  }

  render(t) {
    const draft = this.host.draft();
    const verdicts = this.host.verdicts();
    const canComment = this.host.canComment();
    if (!canComment && verdicts.length === 0) return div();
    const count = draft?.comments.length ?? 0;
    const trigger = div().relative().child(h_flex().id("compose-open").size(38).items_center().justify_center().rounded_full().border_1().border_color(t.borderStrong).bg(t.popover).shadow_md().text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.message)).tooltip(count > 0 ? "Terminer la revue" : "Commenter ou relire").on_click((_event, cx) => { if (this.isOpen) { this.isOpen = false; cx.notify(); } else this.open(cx); })
      .child(icon(this.isOpen ? "x" : "message-square", 17)))
      .when(count > 0, (el) => el.child(h_flex().absolute().top(-3).right(-3).h(16).min_w(16).px(4).items_center().justify_center().rounded_full().bg(t.primary).text_size(TEXT.tiny).font_semibold().text_color(t.primaryForeground).child(String(count))));
    return v_flex().absolute().right(16).bottom(14).gap(8).items_end()
      .when(this.isOpen, (el) => el.child(this.card(t, { draft, verdicts, canComment })))
      .child(trigger);
  }

  card(t, { draft, verdicts, canComment }) {
    const isReview = this.mode === "review" && verdicts.length > 0;
    const modes = [...(canComment ? [{ id: "comment", label: "Commenter" }] : []), ...(verdicts.length ? [{ id: "review", label: draft?.comments.length ? `Revue (${draft.comments.length})` : "Revue" }] : [])];
    return v_flex().id("compose-card").w(WIDTH).p(12).gap(10).rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg()
      .child(h_flex().gap(8).items_center()
        .child(modes.length > 1 ? segmented("compose-mode", modes, isReview ? "review" : "comment", t, (mode, cx) => this.open(cx, mode)) : div().text_size(TEXT.row).font_medium().child(modes[0].label))
        .child(div().flex_1())
        .when(isReview && draft.started, (el) => el.child(iconButton("compose-discard", "trash-2", "Jeter ce brouillon de revue", t, (cx) => this.host.discard(cx), { size: 26, glyph: 14 })))
        .child(iconButton("compose-close", "x", "Fermer", t, (cx) => { this.isOpen = false; cx.notify(); }, { size: 26, glyph: 14 })))
      .child(isReview ? this.reviewForm(t, draft, verdicts) : this.commentForm(t));
  }

  commentForm(t) {
    return v_flex().gap(10).child(areaFrame("compose-comment", this.comment, t))
      .child(h_flex().gap(8).justify_end().child(button("compose-send", this.sending ? "Envoi…" : "Commenter", "primary", t, (cx) => this.sendComment(cx), { disabled: Boolean(this.sending) || !this.comment.value().trim() })));
  }

  reviewForm(t, draft, verdicts) {
    return v_flex().gap(10)
      .when(draft.comments.length > 0, (el) => el.child(v_flex().id("compose-pending").max_h(150).overflow_y_scroll().p(4).rounded(RADIUS.lg).border_1().border_color(t.border)
        .children(draft.comments.map((comment, index) => h_flex().id(`compose-pending-${index}`).h(26).flex_none().px(6).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.note).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`${comment.path}:${comment.line}`)
          .on_click((_event, cx) => this.host.openComment(comment, cx))
          .child(div().flex_none().max_w(170).truncate().text_color(t.muted).child(`${comment.path.split("/").at(-1)}:${comment.line}`))
          .child(div().flex_1().min_w(0).truncate().child(comment.body.split("\n")[0]))
          .child(iconButton(`compose-drop-${index}`, "x", "Retirer ce commentaire", t, (cx) => this.host.dropComment(comment, cx), { size: 18, glyph: 11 }))))))
      .child(areaFrame("compose-review", this.review, t))
      .child(h_flex().gap(6).flex_wrap().justify_end().children(verdicts.map((verdict) => {
        const refusal = draft.refusal(verdict);
        return button(`compose-${verdict}`, this.sending === verdict ? "Envoi…" : VERDICT_MARKS[verdict].label, VERDICT_KINDS[verdict] ?? "outline", t, (cx) => this.sendReview(cx, verdict), { icon: VERDICT_MARKS[verdict].icon, disabled: Boolean(this.sending) || refusal !== null, hint: refusal });
      })));
  }
}

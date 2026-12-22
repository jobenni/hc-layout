// Confirmations before anything that cannot be taken back: a merge, a close, a review thrown away.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { button, notice } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { bindDialogKeys, checkLine, dialogLayer } from "./git-dialogs-parts.js";
import { MERGE_METHODS } from "./pull-requests-model.js";
import { preference } from "./settings-preferences.js";

/** `confirm(cx)` gives a promise: the dialog closes once it is kept, and shows why when it is not. */
class Confirmation {
  constructor({ title, description = null, verb, danger = false, confirm, onClose }) {
    Object.assign(this, { title, description, verb, danger, confirm, onClose });
    this.busy = false;
    this.problem = null;
  }

  close(cx) {
    if (this.busy) return;
    this.onClose(cx);
    cx.notify();
  }

  run(cx) {
    if (this.busy) return;
    this.busy = true;
    this.problem = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.confirm(cx);
        this.onClose(cx);
      } catch (error) {
        this.problem = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  body(_t) { return null; }

  render(t) {
    const body = this.body(t);
    const problem = this.problem === null ? null : notice("confirm-problem", this.problem, "error", t);
    const content = body === null && problem === null ? null : v_flex().gap(12).when(body !== null, (el) => el.child(body)).when(problem !== null, (el) => el.child(problem));
    const footer = h_flex().gap(8)
      .child(button("confirm-cancel", "Annuler", "ghost", t, (cx) => this.close(cx), { disabled: this.busy }))
      .child(button("confirm-run", this.busy ? "En cours…" : this.verb, this.danger ? "danger" : "primary", t, (cx) => this.run(cx), { disabled: this.busy }));
    return dialogLayer("confirm-dialog", { title: this.title, description: this.description, width: 460, content, footer, onClose: (cx) => this.close(cx), onConfirm: (cx) => this.run(cx) }, t);
  }
}

class MergeDialog extends Confirmation {
  constructor({ pull, automatic, merge, onClose }) {
    super({
      title: automatic ? `Fusionner #${pull.number} dès que possible ?` : `Fusionner #${pull.number} dans « ${pull.baseBranch} » ?`,
      description: pull.title, verb: automatic ? "Activer la fusion automatique" : "Fusionner", onClose,
      confirm: (cx) => merge({ method: this.method, deleteBranch: this.deleteBranch }, cx),
    });
    this.pull = pull;
    const wanted = preference("mergeMethod");
    const kept = wanted === "last" ? localStorage.getItem("merge.method") : wanted;
    this.method = pull.mergeMethods.includes(kept) ? kept : pull.mergeMethods[0];
    this.deleteBranch = localStorage.getItem("merge.deleteBranch") === "yes";
  }

  body(t) {
    return v_flex().gap(12)
      .when(this.pull.blockedBy !== null, (el) => el.child(notice("merge-blocked", this.pull.blockedBy, "warning", t)))
      .child(v_flex().gap(4).children(this.pull.mergeMethods.map((method) => {
        const on = method === this.method;
        return h_flex().id(`merge-method-${method}`).px(10).py(7).gap(10).items_center().rounded(RADIUS.lg).border_1().border_color(on ? t.primary : t.border).bg(on ? withAlpha(t.primary, 0.08) : t.card).cursor_pointer()
          .on_click((_event, cx) => { this.method = method; localStorage.setItem("merge.method", method); cx.notify(); })
          .child(icon(on ? "circle-dot" : "circle", 14, on ? t.primary : t.muted))
          .child(v_flex().child(div().text_size(TEXT.row).font_medium().child(MERGE_METHODS[method].label)).child(div().text_size(TEXT.note).text_color(t.muted).child(MERGE_METHODS[method].detail)));
      })))
      .child(checkLine("merge-delete", `Supprimer « ${this.pull.headBranch} » ensuite`, this.deleteBranch, t, (cx) => { this.deleteBranch = !this.deleteBranch; localStorage.setItem("merge.deleteBranch", this.deleteBranch ? "yes" : "no"); cx.notify(); }));
  }
}

/** Opened from an event: `page.dialog` holds it, and the page draws it over everything. */
export function confirmOn(page, cx, options) {
  bindDialogKeys(cx);
  page.dialog = new Confirmation({ ...options, onClose: () => { page.dialog = null; } });
  cx.notify();
}

export function confirmMerge(page, cx, options) {
  bindDialogKeys(cx);
  page.dialog = new MergeDialog({ ...options, onClose: () => { page.dialog = null; } });
  cx.notify();
}

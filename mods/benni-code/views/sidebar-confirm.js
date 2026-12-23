// A yes or no asked above the window before something is done to threads. Closing the question ends its copy of the
// mod with its tasks, so what was asked is done by the copy that runs the window's commands (« confirmed »).

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, run } from "herdr";
import { button } from "../ui/controls.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";

/** @type {{ question?: string, detail?: string, verb?: string, act: (engine: object, cx: object) => void } | null} */
let asked = null;

export function askFirst(question) {
  asked = question;
  openOverlay({ mod: "benni-code", props: { role: "confirm" }, kind: "dialog", frame: "none", width: 420 });
}

/** Runs `act(engine, cx)` in the copy that runs the window's commands: it outlives the row or the dialog that asks. */
export function actAsWindow(act) {
  asked = { act };
  run("benni-code.confirmed");
}

/** What the answer yes does, once. */
export function doConfirmed(engine, cx) {
  const { act } = asked ?? {};
  asked = null;
  act?.(engine, cx);
}

export class ConfirmScreen {
  constructor(_engine, { overlay }) { this.overlay = overlay; }

  init(cx) {
    this.keyboard = cx.focus_handle();
    cx.timer.after(30, () => this.keyboard.focus());
  }

  answer(isYes) {
    closeOverlay(this.overlay);
    if (isYes) run("benni-code.confirmed");
    else asked = null;
  }

  render() {
    const t = tokens();
    if (asked === null) return div();
    return v_flex().id("confirm").w_full().p(18).gap(12).rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).text_color(t.foreground)
      .track_focus(this.keyboard).on_key_down(({ key }, cx) => { if (key !== "enter") return; cx.stop_propagation(); this.answer(true); })
      .child(div().whitespace_normal().text_size(TEXT.body).font_medium().child(asked.question))
      .child(div().whitespace_normal().text_size(TEXT.row).text_color(t.muted).child(asked.detail))
      .child(h_flex().justify_end().gap(8).child(button("confirm-no", "Annuler", "ghost", t, () => this.answer(false))).child(button("confirm-yes", asked.verb, "primary", t, () => this.answer(true))));
  }
}

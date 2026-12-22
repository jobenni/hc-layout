// The frame of a dialog drawn inside a view: a dimmed layer over it, a card, its buttons. Escape closes it,
// Cmd+Enter does its main action.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea } from "gpui-base";
import { iconButton } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { icon } from "../ui/icons.js";
import { BODY_LINE, RADIUS, TEXT } from "../ui/tokens.js";

const DIALOG_CONTEXT = "BenniDialog";
let keysAreBound = false;

/** Call it from the event that opens a dialog: keys cannot be bound during a render. */
export function bindDialogKeys(cx) {
  if (keysAreBound) return;
  keysAreBound = true;
  cx.bind_keys([
    { keystroke: "escape", action: "benni_dialog_close", context: DIALOG_CONTEXT },
    { keystroke: "escape", action: "benni_dialog_close", context: `${DIALOG_CONTEXT} > Input` },
    { keystroke: "cmd-enter", action: "benni_dialog_confirm", context: DIALOG_CONTEXT },
    { keystroke: "cmd-enter", action: "benni_dialog_confirm", context: `${DIALOG_CONTEXT} > Input` },
  ]);
}

/** Covers the nearest `relative()` parent: put it last in it. `content` and `footer` are elements. */
export function dialogLayer(id, { title, description = null, width = 520, content = null, footer, onClose, onConfirm = () => {} }, t) {
  return div().id(id).absolute().inset_0().flex().items_center().justify_center().p(20).bg(withAlpha("#000000", 0.45))
    .key_context(DIALOG_CONTEXT)
    .on_action("benni_dialog_close", (_event, cx) => onClose(cx))
    .on_action("benni_dialog_confirm", (_event, cx) => onConfirm(cx))
    .on_mouse_down("left", (_event, cx) => { cx.stop_propagation(); onClose(cx); })
    .on_scroll_wheel((_event, cx) => cx.stop_propagation())
    .child(v_flex().id(`${id}-card`).w_full().max_w(width).max_h("100%").rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg().overflow_hidden()
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .child(h_flex().flex_none().pl(18).pr(12).pt(14).pb(content ? 10 : 4).gap(10).items_start()
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().whitespace_normal().text_size(TEXT.body).font_semibold().text_color(t.foreground).child(title))
          .when(Boolean(description), (el) => el.child(div().whitespace_normal().text_size(TEXT.row).text_color(t.muted).child(description))))
        .child(iconButton(`${id}-close`, "x", "Fermer (Échap)", t, onClose)))
      .when(content !== null, (el) => el.child(div().id(`${id}-content`).flex_1().min_h(0).overflow_y_scroll().px(18).pb(14).child(content)))
      .child(h_flex().flex_none().flex_wrap().px(18).pt(content ? 12 : 10).pb(14).gap(8).justify_end().items_center().when(content !== null, (el) => el.border_t_1().border_color(t.borderSoft)).child(footer)));
}

/** A labelled field; `area` for a TextareaState, else an InputState. */
export function field(id, name, state, t, { area = false } = {}) {
  return v_flex().w_full().gap(5)
    .child(div().text_size(TEXT.note).font_medium().text_color(t.muted).child(name))
    .child(area ? areaFrame(id, state, t) : div().id(id).w_full().h(32).px(10).flex().items_center().rounded(RADIUS.lg).border_1().border_color(t.input).bg(t.card).text_size(TEXT.row).text_color(t.foreground).cursor_text().on_click(() => state.focus()).child(div().w_full().child(Input.new(state))));
}

export const areaFrame = (id, state, t) => div().id(id).w_full().px(10).py(7).rounded(RADIUS.lg).border_1().border_color(t.input).bg(t.card)
  .text_size(TEXT.row).line_height(BODY_LINE).text_color(t.foreground).cursor_text().on_click(() => state.focus()).child(Textarea.new(state));

/** `state`: "on", "off" or "some". */
export function checkMark(id, state, t, onFlip) {
  const filled = state !== "off";
  return h_flex().id(id).size(16).flex_none().items_center().justify_center().rounded(RADIUS.sm).border_1().border_color(filled ? t.primary : t.borderStrong).bg(filled ? t.primary : t.card)
    .cursor_pointer().on_click((_event, cx) => { cx.stop_propagation(); onFlip(cx); })
    .when(filled, (el) => el.child(icon(state === "some" ? "minus" : "check", 11, t.primaryForeground)));
}

/** « ☐ Brouillon »: a check mark whose label flips it too. */
export const checkLine = (id, text, on, t, onFlip) => h_flex().id(`${id}-line`).w_full().gap(8).items_center().text_size(TEXT.row).text_color(t.foreground).cursor_pointer().on_click((_event, cx) => onFlip(cx))
  .child(checkMark(id, on ? "on" : "off", t, onFlip)).child(div().flex_1().min_w(0).whitespace_normal().child(text));

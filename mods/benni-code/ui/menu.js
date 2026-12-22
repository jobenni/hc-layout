// Menus and popovers, drawn above the window by the view that opens them (the view keeps what is open).
//
//   popover(id, trigger, open, content, onClose, …)   any surface anchored to its trigger
//   menuSurface(id, t, items, …)                      a list of items
//   pointerMenu(id, at, content, onClose)             the same at the pointer, for a right-click
//
// An item: { label, icon?, detail?, hint?, checked?, danger?, disabled?, run(cx) }, "separator", or { title }.

import { div } from "gpui-kit";
import { h_flex, v_flex, Popup } from "gpui-base";
import { RADIUS, TEXT } from "./tokens.js";
import { withAlpha } from "./color.js";
import { icon } from "./icons.js";

/** The rounded raised surface of every menu, popover and card. */
export const surface = (id, t) => v_flex().id(id).p(4).rounded(RADIUS.xl).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg()
  .text_size(TEXT.row).text_color(t.foreground);

function menuItem(id, item, t, onClose) {
  const ink = item.danger ? t.error : t.foreground;
  return h_flex().id(id).min_h(28).px(8).py(4).gap(8).flex_none().items_center().rounded(RADIUS.md).text_color(ink)
    .when(Boolean(item.highlighted), (el) => el.bg(t.hover))
    .when(Boolean(item.hint), (el) => el.tooltip(item.hint))
    .when(Boolean(item.disabled), (el) => el.opacity(0.45))
    .when(!item.disabled, (el) => el.cursor_pointer().hover((s) => s.bg(item.danger ? withAlpha(t.error, 0.12) : t.hover))
      .on_click((_event, cx) => { cx.stop_propagation(); if (!item.staysOpen) onClose(cx); item.run(cx); }))
    .when(Boolean(item.icon), (el) => el.child(icon(item.icon, 15, item.danger ? t.error : t.muted)))
    .child(v_flex().flex_1().min_w(0)
      .child(div().truncate().child(item.label))
      .when(Boolean(item.detail), (el) => el.child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(item.detail))))
    .when(Boolean(item.value), (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(item.value)))
    .when(item.checked === true, (el) => el.child(icon("check", 14, t.foreground)));
}

/** A menu's list. `width` in px; it scrolls past `tallest`, and from code with `handle`, a ScrollHandle. */
export function menuSurface(id, t, items, onClose, { width = 220, tallest = 420, handle = null } = {}) {
  return surface(id, t).w(width).child(v_flex().id(`${id}-list`).max_h(tallest).overflow_y_scroll().when(handle !== null, (el) => el.track_scroll(handle))
    .children(items.filter(Boolean).map((item, index) => {
      if (item === "separator") return div().h(1).mx(8).my(4).flex_none().bg(t.border);
      if (item.title) return div().px(8).pt(6).pb(3).flex_none().text_size(TEXT.small).font_medium().text_color(t.muted).child(item.title);
      return menuItem(`${id}-${index}`, item, t, onClose);
    })));
}

/**
 * `content` (an element, or null when closed) opens against `trigger`; a press outside closes it.
 * `corner` is the corner of the content that touches the trigger: top_left and top_right open below it,
 * bottom_left and bottom_right above.
 */
export function popover(id, trigger, content, onClose, { corner = "top_left", gap = 4 } = {}) {
  const opensUp = corner.startsWith("bottom");
  return Popup.new(id, trigger).anchor(corner)
    .when(content !== null, (el) => el.content(div().id(`${id}-popped`).when(opensUp, (box) => box.pb(gap)).when(!opensUp, (box) => box.pt(gap))
      .on_mouse_down_out((_event, cx) => { onClose(cx); cx.notify(); })
      .child(content)));
}

/** A menu at `at` ({x, y} in the px of the element that holds it, which must be relative()). */
export function pointerMenu(id, at, content, onClose) {
  return div().absolute().left(at.x).top(at.y).size(1).child(popover(id, div().size(1), content, onClose, { gap: 0 }));
}

// Small pieces every view is made of. Each takes `t` (tokens()) and gives back an element to chain on.
//
//   button(id, label, kind, t, onPress, …)   28 px: primary, outline, ghost, danger, soft
//   iconButton(id, name, hint, t, onPress)    a square icon, dim until hovered
//   row(id, t, onPress)                       a 32 px clickable line (details card, lists)
//   section(id, title, t, …)                  a titled group with a line above
//   chip, badge, countLabel, kbd              small labels
//   toggle, segmented, progressLine           a switch, a choice, a bar with a tick
//   notice, emptyState, skeletonLine          what to say when something is wrong, empty or loading
//   scrollArea(id, content, …)                a scrolling body with its bar

import { div } from "gpui-kit";
import { h_flex, v_flex, Scrollbar } from "gpui-base";
import { preference } from "../views/settings-preferences.js";
import { RADIUS, TEXT } from "./tokens.js";
import { withAlpha } from "./color.js";
import { icon } from "./icons.js";

const CLEAR = "#00000000";

const BUTTON_LOOKS = {
  primary: (t) => ({ fill: t.primary, edge: t.primary, ink: t.primaryForeground, over: withAlpha(t.primary, 0.88) }),
  danger: (t) => ({ fill: withAlpha(t.error, 0.12), edge: withAlpha(t.error, 0.3), ink: t.error, over: withAlpha(t.error, 0.2) }),
  outline: (t) => ({ fill: t.card, edge: t.borderStrong, ink: t.foreground, over: t.hover }),
  soft: (t) => ({ fill: t.accent, edge: CLEAR, ink: t.foreground, over: t.hover }),
  ghost: (t) => ({ fill: CLEAR, edge: CLEAR, ink: t.muted, over: t.hover }),
};

/** A text button. `height` 28 (default) or 24; `icon` before the label, `trailing` (an icon name) after it. */
export function button(id, label, kind, t, onPress, { icon: leading = null, trailing = null, disabled = false, hint = null, height = 28 } = {}) {
  const look = BUTTON_LOOKS[kind](t);
  return h_flex().id(id).h(height).px(height < 28 ? 7 : 10).gap(6).flex_none().items_center().justify_center().rounded(RADIUS.lg)
    .border_1().border_color(look.edge).bg(look.fill).text_color(look.ink).text_size(height < 28 ? TEXT.note : TEXT.row).font_medium().whitespace_nowrap()
    .when(Boolean(hint), (el) => el.tooltip(hint))
    .when(disabled, (el) => el.opacity(0.5))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(look.over).text_color(kind === "ghost" ? t.foreground : look.ink))
      .on_click((_event, cx) => { cx.stop_propagation(); onPress(cx); }))
    .when(Boolean(leading), (el) => el.child(icon(leading, height < 28 ? 13 : 15)))
    .when(Boolean(label), (el) => el.child(label))
    .when(Boolean(trailing), (el) => el.child(icon(trailing, 12).opacity(0.7)));
}

/** A square icon button; its click, `onPress(cx, event)`, never reaches what is under it. `on` keeps it lit. */
export function iconButton(id, name, hint, t, onPress, { size = 28, glyph = Math.round(size * 0.57), disabled = false, on = false, color = null } = {}) {
  return h_flex().id(id).size(size).flex_none().items_center().justify_center().rounded(RADIUS.md)
    .text_color(color ?? (on ? t.foreground : t.muted)).tooltip(hint)
    .when(on, (el) => el.bg(t.accent))
    .when(disabled, (el) => el.opacity(0.35))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(color ?? t.foreground))
      .on_click((event, cx) => { cx.stop_propagation(); onPress(cx, event); }))
    .child(icon(name, glyph));
}

/** A 32 px line that lights up (26 px when `t.dense`); without `onPress` it is only text. */
export function row(id, t, onPress = null) {
  return h_flex().id(id).h(t.dense ? 26 : 32).w_full().min_w(0).px(10).gap(10).flex_none().items_center().rounded(RADIUS.lg)
    .text_size(TEXT.row).font_medium().text_color(withAlpha(t.foreground, 0.8))
    .when(Boolean(onPress), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => { cx.stop_propagation(); onPress(cx); }));
}

/** Text that takes the room left and ends with an ellipsis. */
export const label = (text) => div().flex_1().min_w(0).truncate().child(text);

/** A group of a card or a page: 11 px title, `right` at its end, `rule` draws the line above; tighter when `t.dense`. */
export function section(id, title, t, { right = null, rule = true } = {}) {
  return v_flex().id(id).w_full().flex_none().px(8).pt(t.dense ? 4 : 8).pb(t.dense ? 5 : 10)
    .when(rule, (el) => el.border_t_1().border_color(t.borderSoft))
    .when(Boolean(title), (el) => el.child(h_flex().h(t.dense ? 22 : 28).mb(t.dense ? 0 : 2).px(10).gap(8).items_center().justify_between()
      .child(div().text_size(TEXT.small).font_medium().text_color(t.muted).child(title))
      .when(Boolean(right), (head) => head.child(right))));
}

/** A small outlined label: a file, a branch, an attachment. */
export function chip(id, text, t, { icon: leading = null, onPress = null, onRemove = null, tint = null } = {}) {
  return h_flex().id(id).h(24).max_w(260).px(7).gap(5).flex_none().items_center().rounded(RADIUS.md).border_1()
    .border_color(tint ? withAlpha(tint, 0.35) : t.border).bg(tint ? withAlpha(tint, 0.1) : t.accent)
    .text_size(TEXT.note).text_color(tint ?? t.foreground)
    .when(Boolean(onPress), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => { cx.stop_propagation(); onPress(cx); }))
    .when(Boolean(leading), (el) => el.child(icon(leading, 13, tint ?? t.muted)))
    .child(div().min_w(0).truncate().child(text))
    .when(Boolean(onRemove), (el) => el.child(iconButton(`${id}-remove`, "x", "Retirer", t, onRemove, { size: 16, glyph: 11 })));
}

/** A tinted pill: a state in one word. */
export function badge(text, tint, { icon: leading = null } = {}) {
  return h_flex().h(18).px(6).gap(4).flex_none().items_center().rounded(RADIUS.sm).bg(withAlpha(tint, 0.13)).text_color(tint)
    .text_size(TEXT.small).font_medium().whitespace_nowrap()
    .when(Boolean(leading), (el) => el.child(icon(leading, 11)))
    .child(text);
}

export const countLabel = (count, t) => div().flex_none().text_size(TEXT.note).font_normal().text_color(t.faint).child(String(count));

export const kbd = (keys, t) => h_flex().h(18).min_w(18).px(4).flex_none().items_center().justify_center().rounded(RADIUS.sm).bg(t.accent)
  .text_size(TEXT.small).text_color(t.muted).child(keys);

/** An on/off switch whose knob slides. */
export function toggle(id, on, t, onFlip, { disabled = false } = {}) {
  return div().id(id).relative().w(30).h(18).flex_none().rounded_full().bg(on ? t.primary : t.input)
    .when(disabled, (el) => el.opacity(0.4))
    .when(!disabled, (el) => el.cursor_pointer().on_click((_event, cx) => { cx.stop_propagation(); onFlip(cx); }))
    .child(div().id(`${id}-knob`).absolute().top(2).left(on ? 14 : 2).size(14).rounded_full().bg("#ffffff").when(preference("motion") > 0, (el) => el.transition("left", preference("motion"))));
}

/** One choice among a few: `options` are { id, label, icon?, hint? }. */
export function segmented(id, options, chosen, t, onPick) {
  return h_flex().id(id).h(28).p(2).gap(2).flex_none().items_center().rounded(RADIUS.lg).bg(t.accent)
    .children(options.map((option) => {
      const on = option.id === chosen;
      return h_flex().id(`${id}-${option.id}`).h_full().px(9).gap(6).flex_none().items_center().rounded(RADIUS.md)
        .text_size(TEXT.note).text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.pressed).font_medium())
        .when(Boolean(option.hint), (el) => el.tooltip(option.hint))
        .when(!on, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => { cx.stop_propagation(); onPick(option.id, cx); }))
        .when(Boolean(option.icon), (el) => el.child(icon(option.icon, 13)))
        .child(option.label);
    }));
}

/** A 3 px bar, `percent` of it filled, with an optional `tick` (0 to 100). */
export function progressLine(percent, t, { tint = null, tick = null } = {}) {
  const share = Math.max(0, Math.min(100, percent));
  return div().relative().flex_1().min_w(40).h(9)
    .child(div().absolute().left(0).right(0).top(3).h(3).rounded_full().bg(withAlpha(t.muted, 0.25)))
    .when(share > 0, (el) => el.child(div().absolute().left(0).top(3).h(3).min_w(4).w(`${share}%`).rounded_full().bg(tint ?? t.muted)))
    .when(tick !== null, (el) => el.child(div().absolute().top(0).h(9).w(1).left(`${Math.max(0, Math.min(99, tick))}%`).bg(withAlpha(t.foreground, 0.75))));
}

/** A line about something wrong or worth knowing. `tone`: info, warning or error. */
export function notice(id, text, tone, t, { action = null } = {}) {
  const tint = { info: t.info, warning: t.warning, error: t.error }[tone];
  const glyph = { info: "info", warning: "triangle-alert", error: "circle-alert" }[tone];
  return h_flex().id(id).w_full().px(12).py(8).gap(9).items_start().rounded(RADIUS.xl).border_1().border_color(withAlpha(tint, 0.25)).bg(withAlpha(tint, 0.08))
    .text_size(TEXT.row).text_color(t.foreground)
    .child(div().pt(2).child(icon(glyph, 14, tint)))
    .child(div().flex_1().min_w(0).whitespace_normal().child(text))
    .when(Boolean(action), (el) => el.child(action));
}

/** What an empty place says: an icon, a line, a hint and an optional button. */
export function emptyState(id, name, title, hint, t, { action = null } = {}) {
  return v_flex().id(id).size_full().p(24).gap(10).items_center().justify_center()
    .child(h_flex().size(40).items_center().justify_center().rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card).child(icon(name, 18, t.muted)))
    .child(div().text_size(TEXT.body).font_medium().text_color(t.foreground).text_center().child(title))
    .when(Boolean(hint), (el) => el.child(div().max_w(340).whitespace_normal().text_size(TEXT.row).text_color(t.muted).text_center().child(hint)))
    .when(Boolean(action), (el) => el.child(div().pt(4).child(action)));
}

export const skeletonLine = (width, t, height = 10) => div().h(height).w(width).flex_none().rounded(RADIUS.sm).bg(t.hover).loop("opacity", { from: 1, to: 0.45, period: 1300 });

/** A scrolling body that fills its place: `content` is a v_flex; `handle` a ScrollHandle to move it from code. */
export function scrollArea(id, content, { handle = null } = {}) {
  return div().flex_1().min_h(0).w_full().relative()
    .child(content.id(id).absolute().inset_0().overflow_y_scroll().when(Boolean(handle), (el) => el.track_scroll(handle)))
    .child(Scrollbar.vertical(id).absolute().inset_0());
}

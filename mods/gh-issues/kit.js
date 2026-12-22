// The benni UI kit: Réglages, Routines, Issues and the Cockpit's « + Claude » dialog draw their buttons,
// switches, cards and notices from it. Herdr refuses imports between mods, so benni-settings, benni-routines,
// gh-issues and benni-cockpit each carry this same file, character for character (test/kit-copies.test.js).

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";

const KNOB_MOTION = { duration: 140, easing: "ease-out" };

/** `color` (#rrggbb or #rrggbbaa, as theme() gives them) at `alpha` (0 to 1) of its own opacity. */
export function withAlpha(color, alpha) {
  const own = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
  return color.slice(0, 7) + Math.round(own * alpha * 255).toString(16).padStart(2, "0");
}

/** A 28 px button: `primary` (accent), `danger` (ansi1), `plain` (raised, outlined) or `ghost` (bare until hovered). */
export function button(id, label, kind, t, onPress, { icon = null, disabled = false, shortcut = null, tooltip = null } = {}) {
  const look = {
    primary: [t.accent, t.accent, t.accent_foreground],
    danger: [t.ansi1, t.ansi1, "#ffffff"],
    ghost: [withAlpha(t.accent, 0.0), withAlpha(t.accent, 0.0), t.muted],
  }[kind] ?? [t.input, t.raised, t.foreground];
  const filled = kind === "primary" || kind === "danger";
  return h_flex().id(id).h(28).px(icon && !label ? 0 : 11).gap(6).flex_none().items_center().justify_center().rounded(7).border_1()
    .when(icon && !label, (el) => el.w(28))
    .border_color(look[0]).bg(look[1]).text_color(look[2]).text_size(12).font_medium()
    .when(filled, (el) => el.shadow_xs())
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .when(disabled, (el) => el.opacity(0.4))
    .when(!disabled, (el) => el.cursor_pointer()
      .hover((s) => (filled ? s.opacity(0.9) : s.bg(t.hover).text_color(t.foreground)))
      .active((s) => (filled ? s.opacity(0.8) : s.bg(t.selected)))
      .on_click((_e, cx) => { cx.stop_propagation(); onPress(cx); }))
    .when(Boolean(icon), (el) => el.child(svg(icon).size(13).flex_none()))
    .when(Boolean(label), (el) => el.child(label))
    .when(Boolean(shortcut), (el) => el.child(div().text_size(10.5).font_normal().opacity(0.65).child(shortcut)));
}

/** A square icon button, dim until hovered; `danger` turns it red under the pointer. Its click never reaches the row. */
export function iconButton(id, icon, tooltip, t, onPress, { disabled = false, danger = false, size = 26 } = {}) {
  return h_flex().id(id).size(size).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
    .tooltip(tooltip)
    .when(disabled, (el) => el.opacity(0.35))
    .when(!disabled, (el) => el.cursor_pointer()
      .hover((s) => s.bg(danger ? withAlpha(t.ansi1, 0.12) : t.hover).text_color(danger ? t.ansi1 : t.foreground))
      .active((s) => s.bg(danger ? withAlpha(t.ansi1, 0.2) : t.selected))
      .on_click((_e, cx) => { cx.stop_propagation(); onPress(cx); }))
    .child(svg(icon).size(Math.round(size * 0.54)));
}

/** An on/off switch whose knob slides. */
export function toggle(id, on, t, onFlip, { disabled = false } = {}) {
  return div().id(id).relative().w(32).h(18).flex_none().rounded_full().bg(on ? t.accent : t.input)
    .when(disabled, (el) => el.opacity(0.4))
    .when(!disabled, (el) => el.cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); onFlip(cx); }))
    .child(div().id(`${id}-knob`).absolute().top(2).left(on ? 16 : 2).size(14).rounded_full().bg("#ffffff").shadow_sm()
      .transition("left", KNOB_MOTION));
}

/** A segmented control: `options` are { id, label, icon?, dot?, tooltip? }; the chosen one is raised. */
export function segmented(id, options, chosen, t, onPick, { disabled = false } = {}) {
  return h_flex().id(id).h(28).p(2).gap(2).flex_none().items_center().rounded(8).bg(t.hover)
    .when(disabled, (el) => el.opacity(0.5))
    .children(options.map((option) => {
      const on = option.id === chosen;
      return h_flex().id(`${id}-${option.id ?? "none"}`).h_full().px(10).gap(6).flex_none().items_center().justify_center().rounded(6)
        .text_size(12).text_color(on ? t.foreground : t.muted)
        .when(on, (el) => el.bg(t.popover).font_medium().shadow_xs())
        .when(Boolean(option.tooltip), (el) => el.tooltip(option.tooltip))
        .when(!on && !disabled, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { cx.stop_propagation(); onPick(option.id, cx); }))
        .when(Boolean(option.icon), (el) => el.child(svg(option.icon).size(12).flex_none()))
        .child(option.label)
        .when(Boolean(option.dot), (el) => el.child(div().size(6).flex_none().rounded_full().bg(option.dot)));
    }));
}

/** A small rounded label in a tint: `withAlpha(tint, 0.12)` fill, tint text, an optional leading dot. */
export function pill(text, tint, { dot = false } = {}) {
  return h_flex().h(18).px(7).gap(5).flex_none().items_center().rounded_full().bg(withAlpha(tint, 0.12)).text_color(tint)
    .text_size(10.5).font_medium()
    .when(dot, (el) => el.child(div().size(5).flex_none().rounded_full().bg(tint)))
    .child(text);
}

/** A count in a 16 px pill, neutral or in a tint. */
export function countPill(count, t, tint = null) {
  return div().h(16).min_w(16).px(5).flex_none().rounded_full().flex().items_center().justify_center()
    .text_size(10).font_semibold().bg(tint ? withAlpha(tint, 0.15) : t.hover).text_color(tint ?? t.muted).child(String(count));
}

/** A 28 px square holding an icon (or a letter) in a tint. */
export function tile(content, tint, { size = 28 } = {}) {
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(Math.round(size * 0.29)).bg(withAlpha(tint, 0.12)).text_color(tint)
    .text_size(Math.round(size * 0.43)).font_semibold()
    .child(typeof content === "string" && content.endsWith(".svg") ? svg(content).size(Math.round(size * 0.5)) : content);
}

/** A notice in a tint, with an optional icon: what went wrong, or why something is read only. */
export function notice(id, text, tint, { icon = null } = {}) {
  return h_flex().id(id).w_full().px(11).py(8).gap(9).items_start().rounded(8).border_1().border_color(withAlpha(tint, 0.25)).bg(withAlpha(tint, 0.07))
    .text_size(11.5).text_color(tint)
    .when(Boolean(icon), (el) => el.child(svg(icon).mt(1).size(13).flex_none()))
    .child(div().flex_1().min_w(0).whitespace_normal().child(text));
}

/** A rounded card on `surface`; `rows` are separated by hairlines. */
export function card(id, rows, t) {
  return v_flex().id(id).w_full().flex_none().rounded(10).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
    .children(rows.filter(Boolean).map((row, index) => (index ? row.border_t_1().border_color(t.border) : row)));
}

/** A card row: a title, an optional detail under it, and a control on the right. */
export function settingRow(id, title, detail, control, t, { dimmed = false } = {}) {
  return h_flex().id(id).w_full().px(14).py(11).gap(14).items_center()
    .when(dimmed, (el) => el.opacity(0.5))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(div().text_size(13).font_medium().text_color(t.foreground).child(title))
      .when(Boolean(detail), (el) => el.child(div().w_full().whitespace_normal().text_size(11.5).text_color(t.muted).child(detail))))
    .when(Boolean(control), (el) => el.child(control));
}

/** A group's label above a card: 11 px semibold, muted, with an optional count and a right-hand slot. */
export function groupLabel(text, t, { count = null, right = null } = {}) {
  return h_flex().min_h(22).px(2).gap(7).flex_none().items_center()
    .child(div().text_size(11).font_semibold().text_color(t.muted).child(text))
    .when(count !== null, (el) => el.child(countPill(count, t)))
    .when(Boolean(right), (el) => el.child(div().flex_1()).child(right));
}

/** What an empty list says: an icon in a soft circle, a line, a hint and an optional action, centred. */
export function emptyState(id, icon, title, hint, t, { action = null } = {}) {
  return v_flex().id(id).w_full().py(28).px(16).gap(10).items_center().justify_center()
    .child(h_flex().size(40).items_center().justify_center().rounded_full().bg(t.hover).text_color(t.dim).child(svg(icon).size(18)))
    .child(div().text_size(13).font_medium().text_color(t.foreground).text_center().child(title))
    .when(Boolean(hint), (el) => el.child(div().max_w(320).whitespace_normal().text_size(11.5).text_color(t.muted).text_center().child(hint)))
    .when(Boolean(action), (el) => el.child(div().pt(4).child(action)));
}

/** A pulsing placeholder bar while something loads. */
export const skeletonBar = (width, t, { height = 9 } = {}) => div().h(height).w(width).flex_none().rounded(4).bg(t.hover)
  .loop("opacity", { from: 1, to: 0.45, period: 1300 });

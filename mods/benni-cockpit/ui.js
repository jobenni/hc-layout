// The Cockpit's primitives (design P1 to P12): benni's sidebar idioms (benni-spaces main.js) and the
// routines dialog's buttons, so every Cockpit surface draws the same row, pill, button and notice.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, Progress, ProgressTrack, ProgressIndicator } from "gpui-base";

export const ICONS = {
  gauge: "mods/benni-cockpit/icons/gauge.svg",
  listChecks: "mods/benni-cockpit/icons/list-checks.svg",
  hardDrive: "mods/benni-cockpit/icons/hard-drive.svg",
  mic: "mods/benni-cockpit/icons/mic.svg",
  close: "mods/workspace-chrome/x.svg",
  chevronRight: "mods/workspace-chrome/chevron-right.svg",
  chevronDown: "mods/workspace-chrome/chevron-down.svg",
  copy: "mods/git-graph/icons/copy.svg",
  spinner: "mods/workspace-chrome/spinner.svg",
  chevronUp: "mods/benni-cockpit/icons/chevron-up.svg",
  ellipsis: "mods/benni-cockpit/icons/ellipsis.svg",
  plus: "mods/workspace-chrome/plus.svg",
  gitBranch: "mods/workspace-chrome/git-branch.svg",
  search: "mods/workspace-chrome/search.svg",
  check: "mods/workspace-chrome/check.svg",
  send: "mods/benni-cockpit/icons/send.svg",
};

const BLOCKED_PULSE = { from: 1, to: 0.4, period: 1600 };
export const SECTION_TITLE_INSET = 16;
export const STATUS_COLUMN = 16;

/** P2: a count in a 16 px pill, neutral, or tinted (`tint + "26"` fill, tint text). */
export function countPill(count, t, tint = null) {
  return div().h(16).min_w(16).px(5).flex_none().rounded_full().flex().items_center().justify_center()
    .text_size(10).font_semibold().bg(tint ? tint + "26" : t.hover).text_color(tint ?? t.muted).child(String(count));
}

/** P1: a 28 px section title: an optional 12 px icon, label (11 semibold muted), a count pill, and a right-hand slot. */
export function sectionTitle(label, t, { count = null, right = null, icon = null } = {}) {
  return h_flex().h(28).flex_none().pl(SECTION_TITLE_INSET).pr(8).gap(7).items_center()
    .when(Boolean(icon), (el) => el.child(svg(icon).size(12).flex_none().text_color(t.muted)))
    .child(div().flex_none().text_size(11).font_semibold().text_color(t.muted).child(label))
    .when(count !== null, (el) => el.child(countPill(count, t)))
    .when(Boolean(right), (el) => el.child(div().flex_1()).child(right));
}

/** P3: a 22 px icon button; its click never reaches the row under it. */
export function iconButton(id, icon, tooltip, t, onPress, { disabled = false } = {}) {
  return h_flex().id(id).size(22).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
    .tooltip(tooltip)
    .when(disabled, (el) => el.opacity(0.35))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).active((s) => s.bg(t.selected))
      .on_click((_e, cx) => { cx.stop_propagation(); onPress(cx); }))
    .child(svg(icon).size(14));
}

/** P4: a 20 px step button in a tint (accent, muted, ansi5, ansi1); `busy` replaces its label. */
export function stepButton(id, label, tint, onPress, { busy = null, disabled = false, tooltip = null } = {}) {
  const inert = disabled || Boolean(busy);
  return h_flex().id(id).h(20).px(8).flex_none().items_center().rounded(5).text_size(11).font_medium()
    .border_1().border_color(tint + "55").bg(tint + "1a").text_color(tint)
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .when(disabled, (el) => el.opacity(0.4))
    .when(!inert, (el) => el.cursor_pointer().hover((s) => s.bg(tint + "33")).active((s) => s.bg(tint + "40"))
      .on_click((_e, cx) => { cx.stop_propagation(); onPress(cx); }))
    .child(busy ?? label);
}

/**
 * P5: a dialog's 28 px button, `primary` (accent), `danger` (ansi1, white text) or `plain`;
 * `shortcut` follows the label, fainter.
 */
export function textButton(id, label, kind, t, onPress, { disabled = false, shortcut = null } = {}) {
  const filled = kind === "primary" || kind === "danger";
  const [border, fill, ink] = { primary: [t.accent, t.accent, t.accent_foreground], danger: [t.ansi1, t.ansi1, "#ffffff"] }[kind] ?? [t.input, t.raised, t.foreground];
  return h_flex().id(id).h(28).px(12).gap(6).flex_none().items_center().rounded(7).border_1().text_size(12).font_medium()
    .border_color(border).bg(fill).text_color(ink)
    .when(disabled, (el) => el.opacity(0.4))
    .when(!disabled, (el) => el.cursor_pointer()
      .hover((s) => (filled ? s.opacity(0.9) : s.bg(t.hover)))
      .active((s) => (filled ? s.opacity(0.8) : s.bg(t.selected)))
      .on_click((_e, cx) => onPress(cx)))
    .child(label)
    .when(Boolean(shortcut), (el) => el.child(div().text_size(11).font_normal().opacity(0.7).child(shortcut)));
}

const squareMark = (glyph, t) => div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold()
  .text_color(t.blocked).flex().items_center().justify_center().child(glyph);

/** P6: the status column's mark: question `?` (static), blocked `!` (pulsing), working, done, idle. */
export function statusMark(kind, t) {
  if (kind === "question") return squareMark("?", t);
  if (kind === "blocked") return squareMark("!", t).loop("opacity", BLOCKED_PULSE);
  if (kind === "working") return svg(ICONS.spinner).size(12).flex_none().text_color(t.working).spin(900);
  if (kind === "idle") return div().size(7).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
  return div().size(7).flex_none().rounded(4).bg(kind === "done" ? (t.done ?? t.dim) : t.dim + "00");
}

/** The 16 px column that centres a status mark. */
export const statusColumn = (mark) => h_flex().w(STATUS_COLUMN).flex_none().items_center().justify_center().child(mark);

/** P7: an alert row's fill and its 2 px bar down the left edge. */
export const ALERT_FILL = "10";
export const alertBar = (t) => div().absolute().left(3).top(6).bottom(6).w(2).rounded_full().bg(t.blocked);

/** P8: a notice in a tint: 7 px radius, `12` fill, `55` border, 11.5 text in the tint. */
export function notice(id, tint) {
  return v_flex().id(id).rounded(7).border_1().border_color(tint + "55").bg(tint + "12").px(10).py(8).gap(8)
    .text_size(11.5).text_color(tint);
}

/** P9: the inline red confirmation card. */
export const confirmCard = (id, t) => v_flex().id(id).rounded(8).border_1().border_color(t.ansi1 + "55").bg(t.ansi1 + "0d").p(10).gap(8);

/**
 * P10: a scroll body that takes the space left: `content` (a v_flex) scrolls inside, with its bar.
 * `alwaysBar` keeps the bar visible (while the content overflows).
 */
export function scrollBody(id, content, { alwaysBar = false, onHeight = null } = {}) {
  const bar = Scrollbar.vertical(id).absolute().inset_0();
  return div().id(`${id}-frame`).flex_1().min_h(0).relative()
    .when(Boolean(onHeight), (el) => el.on_size_change((size, cx) => onHeight(size, cx)))
    .child(content.id(id).absolute().inset_0().overflow_y_scroll())
    .child(alwaysBar ? bar.mode("always") : bar);
}

/** P11: a progress bar, `percent` from 0 to 100, announced through Progress. */
export function bar(id, percent, t, { height = 4, fill = t.muted } = {}) {
  const shown = Math.max(0, Math.min(100, Math.round(percent)));
  return Progress.new(id).value(shown).flex_1().min_w(0)
    .child(ProgressTrack.new().w_full().h(height).rounded_full().bg(t.hover)
      .child(ProgressIndicator.new().h_full().rounded_full().w(`${shown}%`).bg(fill).transition("width", 300)));
}

/** P12: a 16 px chip for a project or a machine inside a row. */
export function chip(text, t, { color = t.muted } = {}) {
  return div().h(16).px(5).flex_none().flex().items_center().rounded(4).text_size(10.5).bg(t.hover).text_color(color).child(text);
}

/** A popup list's surface (the Select list look): 8 px radius, `popover`, border, large shadow. */
export const popupSurface = (id, t) => v_flex().id(id).p(4).gap(2).rounded(8).bg(t.popover).border_1().border_color(t.border).shadow_lg();

/** A 28 px row of a popup list, `hover` under the pointer, `selected` when highlighted. */
export function popupRow(id, t, { highlighted = false, onPress }) {
  return h_flex().id(id).h(28).flex_none().px(8).gap(8).items_center().rounded(6).text_size(12.5).cursor_pointer()
    .when(highlighted, (el) => el.bg(t.selected))
    .when(!highlighted, (el) => el.hover((s) => s.bg(t.hover)))
    .active((s) => s.bg(t.selected))
    .on_click((_e, cx) => { cx.stop_propagation(); onPress(cx); });
}

/** A pulsing placeholder bar while something loads (skeleton rows). */
export const skeletonBar = (width, t) => div().h(10).w(width).rounded(4).bg(t.hover).loop("opacity", { from: 1, to: 0.5, period: 1200 });

// What the full pages (usage, scheduled tasks, settings) share: their bar, their column, rows, fields and dialogs.
//
//   pageFrame(id, title, t, { crumbs, controls, body })   the whole page
//   settingsGroup(title, t, { rows, … })                  a titled card of rows
//   settingRow(id, title, description, t, control)        one line of it
//   selectMenu(host, id, options, value, t, onPick)       a drop-down; `host.openMenu` names the one open
//   textBox(state, t)                                     a one-line field
//   confirmDialog(t, question, onClose)                   a question over the page

import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { window as appWindow } from "herdr";
import { button, iconButton } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT } from "../ui/tokens.js";
import { SIDEBAR, isShownNode, openThreads, toggleNode } from "./chat-panels.js";

const TRAFFIC_LIGHTS_WIDTH = 78;
export const PAGE_WIDTH = 1040;
export const FORM_WIDTH = 720;

const separator = (t) => icon("chevron-right", 13, t.faint);

/** `crumbs`: { label, onPress? } after the title; `body` fills the page under the bar. */
export function pageFrame(id, title, t, { crumbs = [], controls = [], body }) {
  const sidebarHidden = !isShownNode(SIDEBAR);
  const lights = sidebarHidden && appWindow()?.platform === "macos" && !appWindow()?.fullscreen;
  const steps = [{ label: title, onPress: crumbs[0]?.onRoot ?? null }, ...crumbs];
  return v_flex().id(id).relative().size_full().bg(t.background).text_color(t.foreground).text_size(TEXT.body)
    .child(h_flex().h(TOPBAR_HEIGHT).flex_none().pl(lights ? TRAFFIC_LIGHTS_WIDTH : 20).pr(10).gap(8).items_center().border_b_1().border_color(t.border)
      .when(sidebarHidden, (el) => el.child(iconButton("show-sidebar", "panel-left", "Afficher la barre latérale", t, () => toggleNode(SIDEBAR))))
      .children(steps.flatMap((step, index) => {
        const last = index === steps.length - 1;
        const text = div().id(`crumb-${index}`).min_w(0).truncate().font_medium().text_color(last ? t.foreground : t.muted)
          .when(!last && Boolean(step.onPress), (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => step.onPress(cx)))
          .child(step.label);
        return index === 0 ? [text] : [separator(t), text];
      }))
      .child(div().flex_1())
      .children(controls)
      .child(iconButton("close-page", "x", "Revenir aux threads", t, () => openThreads())))
    .child(v_flex().flex_1().min_h(0).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).child(body));
}

/** The centered column of a page's scrolling body. */
export const pageColumn = (width = PAGE_WIDTH) => v_flex().w_full().max_w(width).px(24).pt(24).pb(48).gap(28);
export const centered = (column) => div().w_full().flex_none().flex().justify_center().child(column);

export const heading = (text, t) => div().text_size(TEXT.body).font_medium().text_color(t.foreground).child(text);
export const note = (text, t) => div().text_size(TEXT.note).text_color(t.muted).whitespace_normal().child(text);

export function settingsGroup(id, title, t, { description = null, action = null, rows }) {
  return v_flex().id(id).w_full().flex_none().gap(10)
    .child(h_flex().px(4).gap(12).items_center().justify_between()
      .child(v_flex().flex_1().min_w(0).gap(2).child(div().text_size(16).font_semibold().child(title)).when(description !== null, (el) => el.child(note(description, t))))
      .when(action !== null, (el) => el.child(action)))
    .child(v_flex().w_full().rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card).overflow_hidden()
      .children(rows.filter(Boolean).map((row, index) => (index === 0 ? row : row.border_t_1().border_color(t.borderSoft)))));
}

/** A setting: its name and what it does at the left, its control at the right. `lit`: just found by the search. */
export function settingRow(id, title, description, t, control = null, { lit = false } = {}) {
  return h_flex().id(`row-${id}`).w_full().min_h(56).px(16).py(12).gap(24).items_center().justify_between()
    .when(lit, (el) => el.bg(withAlpha(t.primary, 0.12)))
    .child(v_flex().flex_1().min_w(0).gap(3).child(div().font_medium().truncate().child(title)).when(Boolean(description), (el) => el.child(note(description, t))))
    .when(control !== null, (el) => el.child(control));
}

const frameOf = (t, height) => h_flex().h(height).min_w(0).px(10).gap(8).items_center().rounded(RADIUS.lg).border_1().border_color(t.borderStrong).bg(t.background).text_size(TEXT.row);

/** The box around a one-line text state. `glyph` before it, `width` in px (else it fills). */
export function textBox(state, t, { width = null, glyph = null, height = 32 } = {}) {
  return frameOf(t, height).when(width !== null, (el) => el.w(width).flex_none()).when(width === null, (el) => el.w_full())
    .when(glyph !== null, (el) => el.child(icon(glyph, 14, t.muted)))
    .child(div().flex_1().min_w(0).child(Input.new(state)));
}

/**
 * A drop-down among `options`: { id, label, detail?, icon? }. The host keeps which menu is open in `openMenu`.
 * `value` not among them shows as it is.
 */
export function selectMenu(host, id, options, value, t, onPick, { width = 220, corner = "top_right", fill = false } = {}) {
  const open = host.openMenu === id;
  const close = (cx) => { host.openMenu = null; cx.notify(); };
  const chosen = options.find((option) => option.id === value);
  const trigger = frameOf(t, 32).id(`select-${id}`).when(fill, (el) => el.w_full()).when(!fill, (el) => el.w(width).flex_none()).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click((_event, cx) => { cx.stop_propagation(); host.openMenu = open ? null : id; cx.notify(); })
    .when(Boolean(chosen?.icon), (el) => el.child(icon(chosen.icon, 14, t.muted)))
    .child(div().flex_1().min_w(0).truncate().child(chosen?.label ?? value ?? "Choisir"))
    .child(icon("chevrons-up-down", 13, t.faint));
  const items = options.map((option) => ({ label: option.label, detail: option.detail, icon: option.icon, checked: option.id === value, run: (cx) => onPick(option.id, cx) }));
  return popover(`menu-${id}`, trigger, open ? menuSurface(`menu-list-${id}`, t, items, close, { width: Math.max(width, 200), tallest: 360 }) : null, close, { corner });
}

/** `question`: { title, body, confirm, danger, run(cx) } or null. A press beside it, or Annuler, drops it. */
export function confirmDialog(t, question, onClose) {
  return v_flex().id("dialog-shade").absolute().inset_0().items_center().justify_center().bg(withAlpha("#000000", 0.55))
    .on_mouse_down("left", (_event, cx) => { cx.stop_propagation(); onClose(cx); cx.notify(); })
    .child(v_flex().id("dialog").w(420).p(20).gap(12).rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg()
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .child(div().text_size(16).font_semibold().whitespace_normal().child(question.title))
      .child(note(question.body, t))
      .child(h_flex().pt(6).gap(8).justify_end()
        .child(button("dialog-cancel", "Annuler", "ghost", t, (cx) => { onClose(cx); cx.notify(); }))
        .child(button("dialog-confirm", question.confirm, question.danger === false ? "primary" : "danger", t, (cx) => { onClose(cx); question.run(cx); cx.notify(); }))));
}

/** The box around a multi-line text element. */
export const textAreaBox = (element, t) => div().w_full().px(10).py(8).rounded(RADIUS.lg).border_1().border_color(t.borderStrong).bg(t.background).text_size(TEXT.row).line_height("20px").child(element);

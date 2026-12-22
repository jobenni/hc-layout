// The settings of settings-preferences-model.js as rows: the table says the title and the choices, this draws them.
//
//   preferenceRows(page, section, group, t)            those the layout shown can use
//   preferenceGroup(page, id, section, group, title, t, rest)   their card, with `rest` after them; null when it would be empty

import { fonts } from "herdr";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { button, label, toggle } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover, surface } from "../ui/menu.js";
import { RADIUS } from "../ui/tokens.js";
import { PAGES, layoutNode } from "./chat-panels.js";
import { selectMenu, settingsGroup, textBox } from "./settings-page.js";
import { PREFERENCES, isOffered } from "./settings-preferences-model.js";
import { choosePreference, preference } from "./settings-preferences.js";

const FONTS_SHOWN = 60;
const USUAL = "usual";

export const hasBlock = (id) => layoutNode(id) !== null;

/** The font list with its own filter: a machine has hundreds. */
export function fontMenu(page, id, value, onPick, t) {
  const open = page.openMenu === id;
  const close = (cx) => { page.openMenu = null; cx.notify(); };
  const query = page.fields.font.value().trim().toLowerCase();
  const names = open ? fonts().filter((name) => !name.startsWith(".") && name.toLowerCase().includes(query)).slice(0, FONTS_SHOWN) : [];
  const line = (name, text, picked) => h_flex().id(`font-${name}`).h(28).px(8).gap(8).flex_none().items_center().rounded(RADIUS.md).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click((_event, cx) => { close(cx); onPick(picked, cx); }).child(label(text).when(picked !== null, (el) => el.font_family(name))).when(picked === value, (el) => el.child(icon("check", 14)));
  const trigger = button(`pick-${id}`, value ?? "Par défaut", "outline", t, (cx) => { page.fields.font.set_value(""); page.openMenu = open ? null : id; if (page.openMenu) page.fields.font.focus(); cx.notify(); }, { trailing: "chevrons-up-down", height: 32 });
  return popover(`menu-${id}`, trigger, open ? surface(`fonts-${id}`, t).w(280).gap(4).child(textBox(page.fields.font, t, { glyph: "search" }))
    .child(v_flex().id(`font-list-${id}`).h(300).overflow_y_scroll().child(line("default", "Par défaut", null)).children(names.map((name) => line(name, name, name)))) : null, close, { corner: "top_right" });
}

/** The pages the bar shows at its foot: null while all of them are. The settings always stay, to come back here. */
function pagesMenu(page, value, t) {
  const pages = PAGES.filter(({ id }) => id !== "settings");
  const shown = value ?? pages.map(({ id }) => id);
  const open = page.openMenu === "sidebarEntries";
  const close = (cx) => { page.openMenu = null; cx.notify(); };
  const flip = (id) => (cx) => {
    const next = pages.map((one) => one.id).filter((one) => (one === id ? !shown.includes(id) : shown.includes(one)));
    choosePreference("sidebarEntries", next.length === pages.length ? null : next);
    cx.notify();
  };
  const trigger = button("pick-sidebarEntries", value === null ? "Toutes" : `${shown.length} sur ${pages.length}`, "outline", t, (cx) => { page.openMenu = open ? null : "sidebarEntries"; cx.notify(); }, { trailing: "chevrons-up-down", height: 32 });
  return popover("menu-sidebarEntries", trigger, open ? menuSurface("sidebar-entries", t, pages.map(({ id, label: text, icon: glyph }) => ({ label: text, icon: glyph, checked: shown.includes(id), staysOpen: true, run: flip(id) })), close, { width: 230 }) : null, close, { corner: "top_right" });
}

/** Choices only this Mac can list, and those that are several at once. */
const OWN_CONTROLS = {
  sidebarEntries: pagesMenu,
  codeFont: (page, value, t) => fontMenu(page, "codeFont", value, (font) => choosePreference("codeFont", font), t),
  terminalShell: (page, value, t) => selectMenu(page, "terminalShell", [{ id: USUAL, label: "Celui de ce Mac" }, ...page.shells.map((path) => ({ id: path, label: path.split("/").at(-1), detail: path }))], value ?? USUAL, t, (id) => choosePreference("terminalShell", id === USUAL ? null : id), { width: 230 }),
};

function control(page, { name, options }, t) {
  const value = preference(name);
  if (OWN_CONTROLS[name]) return OWN_CONTROLS[name](page, value, t);
  if (options) return selectMenu(page, name, options, value, t, (id, cx) => { choosePreference(name, id); cx.notify(); }, { width: 230 });
  return toggle(name, value, t, (cx) => { choosePreference(name, !value); cx.notify(); });
}

export const preferenceRows = (page, section, group, t) => PREFERENCES.filter((one) => one.section === section && one.group === group && isOffered(one, hasBlock))
  .map((one) => page.row(one.name, one.detail, control(page, one, t), t));

export function preferenceGroup(page, id, section, group, title, t, { before = [], after = [], description = null } = {}) {
  const rows = [...before, ...preferenceRows(page, section, group, t), ...after].filter(Boolean);
  return rows.length === 0 ? null : settingsGroup(id, title, t, { description, rows });
}

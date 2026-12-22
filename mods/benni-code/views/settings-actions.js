// A project's own actions: when each runs, and those its repository offers, which run only once approved here.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { randomUUID } from "crypto";
import { badge, button, iconButton, label } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { TEXT, monoFont } from "../ui/tokens.js";
import { note, selectMenu, settingsGroup, textBox } from "./settings-page.js";

const BY_HAND = "hand";
const MOMENTS = [
  { id: BY_HAND, label: "Quand je la lance", detail: "Depuis la carte de détails, dans un terminal" },
  { id: "worktree", label: "Pour un worktree neuf", detail: "Avant que Claude y travaille" },
  { id: "settle", label: "Au classement du thread", detail: "Dans son worktree, s'il est seul dedans" },
];
export const NEW_ACTION = { runAt: null, waits: true, stopAtSettle: false };
const ACTION_ICONS = ["play", "terminal", "hammer", "wrench", "rocket", "server", "check-check", "download", "globe", "zap"];

const momentOf = ({ runAt }) => MOMENTS.find(({ id }) => id === (runAt ?? BY_HAND));

/** What the repository's own file offers, read when the project opens. */
export class OfferedActions {
  constructor(engine) {
    this.engine = engine;
    this.read = null;
  }

  load(project, cx) {
    this.engine.act(cx, "project.offeredActions", { id: project }, ({ actions }) => { this.read = { project, actions }; });
  }

  render(project, t) {
    const waiting = this.read?.project === project ? this.read.actions.filter(({ approved }) => !approved) : [];
    if (waiting.length === 0) return null;
    const approve = ({ approved: _approved, ...action }) => (cx) => this.engine.act(cx, "project.approveAction", { id: project, action }, (_project, cx) => this.load(project, cx));
    return settingsGroup("offered-actions", "Proposées par le dépôt", t, { description: "Rien n'en tourne tant que tu ne l'as pas ajoutée. Lis la commande d'abord.",
      rows: waiting.map((action, index) => h_flex().id(`offer-${index}`).w_full().px(16).py(10).gap(12).items_center()
        .child(v_flex().flex_1().min_w(0).gap(3).child(h_flex().gap(8).items_center().child(div().font_medium().child(action.name)).child(badge(momentOf(action).label, t.muted))).child(div().w_full().whitespace_normal().font_family(monoFont()).text_size(TEXT.note).text_color(t.muted).child(action.command)))
        .child(button(`offer-add-${index}`, "Ajouter", "outline", t, approve(action), { height: 24 }))) });
  }
}

export function actionsGroup(page, project, t) {
  const { engine, fields } = page;
  const { scripts } = project;
  const save = (next, then = null) => (cx) => engine.act(cx, "project.change", { id: project.id, scripts: next }, then);
  const changed = (id, change) => scripts.map((one) => (one.id === id ? { ...one, ...change } : one));
  const moment = (id, action, onPick) => selectMenu(page, id, MOMENTS, action.runAt ?? BY_HAND, t, (picked, cx) => onPick({ runAt: picked === BY_HAND ? null : picked }, cx), { width: 200 });
  const close = (cx) => { page.openMenu = null; cx.notify(); };
  const glyphMenu = (one) => popover(`script-icon-${one.id}`, iconButton(`script-icon-button-${one.id}`, one.icon, "Changer l'icône", t, (cx) => { page.openMenu = page.openMenu === `icon-${one.id}` ? null : `icon-${one.id}`; cx.notify(); }, { size: 26, glyph: 14 }),
    page.openMenu === `icon-${one.id}` ? menuSurface(`script-icons-${one.id}`, t, ACTION_ICONS.map((glyph) => ({ label: glyph, icon: glyph, checked: glyph === one.icon, run: save(changed(one.id, { icon: glyph })) })), close, { width: 170 }) : null, close);
  const option = (id, on, text, press) => button(id, text, on ? "soft" : "ghost", t, press, { height: 24, icon: on ? "check" : null });
  const script = { name: fields.scriptName.value().trim(), command: fields.scriptCommand.value().trim() };
  const add = save([...scripts, { id: randomUUID(), icon: "play", ...script, ...page.newScript }], (_project, cx) => { fields.scriptName.set_value(""); fields.scriptCommand.set_value(""); page.newScript = { ...NEW_ACTION }; cx.notify(); });
  return settingsGroup("project-scripts", "Actions", t, { description: "Des commandes du projet : lancées à la main, ou toutes seules au bon moment.", rows: [
    ...scripts.map((one) => v_flex().id(`script-${one.id}`).w_full().px(16).py(10).gap(6)
      .child(h_flex().w_full().gap(10).items_center().child(glyphMenu(one)).child(label(one.name).font_medium()).child(moment(`moment-${one.id}`, one, (change, cx) => save(changed(one.id, change))(cx)))
        .child(iconButton(`remove-script-${one.id}`, "trash-2", "Retirer cette action", t, save(scripts.filter(({ id }) => id !== one.id)), { size: 24 })))
      .child(h_flex().w_full().pl(36).gap(6).items_center().child(label(one.command).font_family(monoFont()).text_size(TEXT.note).text_color(t.muted))
        .when(one.runAt === "worktree", (el) => el.child(option(`waits-${one.id}`, one.waits, "Claude attend la fin", save(changed(one.id, { waits: !one.waits })))))
        .when(one.runAt !== "settle", (el) => el.child(option(`stops-${one.id}`, one.stopAtSettle, "S'arrête au classement", save(changed(one.id, { stopAtSettle: !one.stopAtSettle }))))))),
    v_flex().w_full().px(16).py(12).gap(8)
      .child(h_flex().w_full().gap(8).items_center().child(textBox(fields.scriptName, t, { width: 160 })).child(div().flex_1().min_w(0).child(textBox(fields.scriptCommand, t))))
      .child(h_flex().w_full().gap(8).items_center().child(icon("clock", 14, t.muted)).child(moment("moment-new", page.newScript, (change, cx) => { Object.assign(page.newScript, change); cx.notify(); })).child(div().flex_1().min_w(0).child(note(momentOf(page.newScript).detail, t)))
        .child(button("add-script", "Ajouter", "outline", t, add, { icon: "plus", height: 32, disabled: script.name === "" || script.command === "" }))),
  ] });
}

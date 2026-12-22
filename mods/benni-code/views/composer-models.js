// The model menu: a search once there are many, the favourites first, then the effort and the fast mode of the one
// chosen. The favourites are the person's, shared by every place a model is picked.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { setShared, shared } from "herdr";
import { iconButton, kbd } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { menuSurface, surface } from "../ui/menu.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { EFFORT_LABELS, matchingModels } from "./composer-model.js";

const FAVORITES_KEY = "benni-code.favoriteModels";
const SEARCH_FROM = 5;
const WIDTH = 320;

const favorites = () => shared(FAVORITES_KEY) ?? [];
const flipFavorite = (id) => setShared(FAVORITES_KEY, favorites().includes(id) ? favorites().filter((one) => one !== id) : [...favorites(), id]);

export class ModelMenu {
  /** `choose(change, cx)` takes what thread.configure does; `compare(model, cx)` adds or removes one of several. */
  constructor(choose, compare = null) {
    this.choose = choose;
    this.compare = compare;
    this.field = null;
    /** What the last render listed: what a digit picks. */
    this.listed = { models: [], effort: null };
  }

  open(cx) {
    this.field = InputState.new({ placeholder: "Chercher un modèle" });
    this.field.on("change", (_event, cx) => cx.notify());
    cx.timer.after(30, () => this.field?.focus());
  }

  pick(one, effort, cx) {
    this.choose({ model: one.id, ...(one.efforts.includes(effort) || one.efforts.length === 0 ? {} : { effort: one.efforts.at(-1) }) }, cx);
  }

  /** The model at that place of the list, from 1. */
  pickNumber(number, cx) {
    const { models, effort } = this.listed;
    const one = models[number - 1];
    if (one) this.pick(one, effort, cx);
  }

  /** `chosen` is { model, effort, fast, compared }; close(cx) ends the menu. `canCompare`: several may be chosen;
   *  `hasDigits`: Cmd+1 to Cmd+9 reach pickNumber(). */
  render(models, { model, effort, fast, compared = [] }, close, t, { canCompare = false, hasDigits = false } = {}) {
    if (models.length === 0) return menuSurface("model-menu", t, [{ label: "La liste arrive avec la première session", disabled: true, run: () => {} }], close, { width: WIDTH });
    const current = models.find((one) => one.id === model) ?? models[0];
    const found = matchingModels(models, this.field?.value() ?? "", favorites());
    this.listed = { models: found, effort };
    const isCompared = (one) => compared.includes(one.id);
    const line = (one, index) => {
      const isFavorite = favorites().includes(one.id);
      return h_flex().id(`model-${one.id}`).min_h(40).pl(8).pr(4).py(4).gap(8).flex_none().items_center().rounded(RADIUS.md).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((event, cx) => { cx.stop_propagation(); if (canCompare && event.modifiers?.shift) this.compare(one.id, cx); else this.pick(one, effort, cx); })
        .child(v_flex().flex_1().min_w(0).child(div().truncate().child(one.name)).child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(one.description)))
        .when(compared.length > 1 ? isCompared(one) : one.id === current.id, (el) => el.child(icon("check", 14)))
        .when(canCompare, (el) => el.child(iconButton(`compare-${one.id}`, isCompared(one) ? "minus" : "plus", isCompared(one) ? "Ne plus lui envoyer" : "Envoyer aussi à ce modèle (Maj+clic)", t, (cx) => this.compare(one.id, cx), { size: 24, glyph: 13, on: isCompared(one) })))
        .when(hasDigits && index < 9, (el) => el.child(kbd(`⌘${index + 1}`, t)))
        .child(iconButton(`favorite-${one.id}`, "star", isFavorite ? "Retirer des favoris" : "Mettre en favori", t, (cx) => { flipFavorite(one.id); cx.notify(); }, { size: 24, glyph: 13, color: isFavorite ? t.warning : null }));
    };
    const efforts = current.efforts.length > 0 ? [{ title: "Effort" }, ...current.efforts.map((one) => ({ label: EFFORT_LABELS[one], checked: one === effort, run: (cx) => this.choose({ effort: one }, cx) }))] : [];
    const rapid = current.supportsFast && fast !== undefined ? [...(efforts.length > 0 ? ["separator"] : []), { label: "Mode rapide", detail: "Répond plus vite, use plus de limites", icon: "zap", checked: fast, run: (cx) => this.choose({ fast: !fast }, cx) }] : [];
    return v_flex().w(WIDTH).gap(4)
      .child(surface("model-menu", t)
        .when(models.length >= SEARCH_FROM, (el) => el.child(h_flex().h(32).px(8).gap(8).flex_none().items_center().child(icon("search", 14, t.muted)).child(div().flex_1().min_w(0).child(Input.new(this.field)))))
        .child(v_flex().id("model-list").max_h(280).overflow_y_scroll().children(found.map(line)).when(found.length === 0, (el) => el.child(div().px(8).py(8).text_color(t.muted).child("Aucun modèle ne correspond"))))
        .when(compared.length > 1, (el) => el.child(div().px(8).py(8).whitespace_normal().text_size(TEXT.note).text_color(t.info).child(`Le message part à ${compared.length} modèles, chacun dans son thread et son worktree.`))))
      .when(efforts.length + rapid.length > 0, (el) => el.child(menuSurface("effort-menu", t, [...efforts, ...rapid], close, { width: WIDTH })));
  }
}

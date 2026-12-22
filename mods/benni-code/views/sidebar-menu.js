// The actions on one thread, or on those selected: right-click in the sidebar, the title above the conversation.
//
//   this.menu = new ThreadMenu({ engine, threads, rename?, close });
//   this.menu.render(id, t)        its surface; close(cx) runs when it is done
//   this.menu.press(key, cx)       a key while the view that holds it has the keyboard; false when the menu has no use for it
//
// With `group`, the threads are those of that group and the menu acts on the group itself too.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { button } from "../ui/controls.js";
import { dateTime } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, surface } from "../ui/menu.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { copyText, deleteThreads, forkThread, howMany, markThreads, newThreadBeside, referenceOf, regenerateTitle } from "./sidebar-actions.js";
import { GROUP_ICONS, chooseGroupIcon, iconOfGroup, isSideChat, listSideChat, pickableProjects } from "./sidebar-choices.js";
import { parseWakeTime, snoozeChoices } from "./sidebar-model.js";

const WIDTH = 270;
const GROUP_ICON_WORDS = { layers: "Pile", rocket: "Fusée", flame: "Flamme", star: "Étoile", target: "Cible", hammer: "Marteau", wrench: "Clé", zap: "Éclair", brain: "Cerveau", shield: "Bouclier", "book-open": "Livre", tag: "Étiquette" };

const choosable = (items) => items.filter((item) => item && item !== "separator" && !item.title && !item.disabled);

export class ThreadMenu {
  /** `rename(cx)` starts the renaming where the title is; without it that entry is left out. */
  constructor({ engine, threads, rename = null, close, level = null, group = null }) {
    Object.assign(this, { engine, threads, rename, close, level, group });
    /** The entry the arrows stand on, among those that can be chosen; -1 before the first arrow. */
    this.at = -1;
    /** What is being asked in words: { question, submitLabel, hint(text), read(text) → value or null, submit(value, cx) }. */
    this.form = null;
    this.field = null;
  }

  go(level) {
    return { staysOpen: true, opens: true, run: (cx) => { this.level = level; this.at = this.at < 0 ? -1 : 0; cx.notify(); } };
  }

  mark(change) {
    return (cx) => markThreads(this.engine, cx, this.threads, change);
  }

  render(id, t) {
    if (this.form !== null) return this.formSurface(id, t);
    const items = this.items();
    const chosen = choosable(items)[this.at];
    return menuSurface(id, t, items.map((item) => (item === chosen && chosen ? { ...item, highlighted: true } : item)), this.close, { width: WIDTH, tallest: 520 });
  }

  items() {
    const levels = { snooze: () => this.snooze(), copy: () => this.copy(), group: () => this.groupChoices(), icon: () => this.groupIcons(), link: () => this.link(), move: () => this.move(), delete: () => this.confirmDelete() };
    if (this.level !== null) return levels[this.level]();
    if (this.group !== null) return this.wholeGroup();
    return this.threads.length === 1 ? this.one(this.threads[0]) : this.several();
  }

  press(key, cx) {
    if (this.form !== null) return false;
    const choices = choosable(this.items());
    const chosen = choices[this.at];
    if (key === "down") this.at = (this.at + 1) % choices.length;
    else if (key === "up") this.at = (Math.max(this.at, 0) - 1 + choices.length) % choices.length;
    else if (key === "escape" || (key === "left" && this.level === null)) this.close(cx);
    else if (key === "left") this.go(null).run(cx);
    else if (chosen && (key === "enter" || (key === "right" && chosen.opens))) {
      if (!chosen.staysOpen) this.close(cx);
      chosen.run(cx);
    } else return false;
    cx.notify();
    return true;
  }

  one(thread) {
    return [
      this.rename && { label: "Renommer", icon: "pencil", run: this.rename },
      { label: "Proposer un autre titre", icon: "wand-sparkles", run: (cx) => regenerateTitle(this.engine, cx, thread) },
      { label: thread.pinnedAt ? "Désépingler" : "Épingler", icon: thread.pinnedAt ? "pin-off" : "pin", run: this.mark({ pinned: !thread.pinnedAt }) },
      { label: thread.settledAt ? "Remettre dans les récents" : "Classer", icon: thread.settledAt ? "undo-2" : "circle-check", run: this.mark({ settled: !thread.settledAt }) },
      thread.snoozedUntil
        ? { label: "Réveiller", icon: "alarm-clock-off", run: this.mark({ snoozedUntil: null }) }
        : { label: "Mettre en veille", icon: "alarm-clock", value: "›", ...this.go("snooze") },
      { label: thread.unread ? "Marquer comme lu" : "Marquer comme non lu", icon: "message-circle", run: this.mark({ read: thread.unread }) },
      "separator",
      { label: "Nouveau thread dans ce projet", icon: "square-pen", run: () => newThreadBeside(thread) },
      { label: "Dupliquer dans un nouveau thread", icon: "git-fork", run: (cx) => forkThread(this.engine, cx, thread.id) },
      { label: "Groupe", icon: "layers", value: this.groupOf(thread)?.name ?? "›", ...this.go("group") },
      { label: "Lier", icon: "link", value: "›", ...this.go("link") },
      isSideChat(thread.id) && { label: "Montrer dans la liste", hint: "Une discussion annexe n'y est pas", icon: "panel-left", run: () => listSideChat(thread.id) },
      this.project(thread)?.scratch && { label: "En faire un projet", hint: "Son dossier devient un projet de la liste", icon: "folder-plus", run: (cx) => this.engine.act(cx, "project.add", { folder: thread.folder }) },
      { label: "Déplacer dans un autre projet", icon: "folder", value: "›", ...this.go("move") },
      this.watching(thread),
      { label: "Reprendre après une limite d'usage", hint: "Claude repart tout seul quand la limite se remet à zéro", icon: "timer", checked: thread.resumeAtReset, run: (cx) => this.engine.act(cx, "thread.resumeAtReset", { id: thread.id, on: !thread.resumeAtReset }) },
      { label: "Copier", icon: "copy", value: "›", ...this.go("copy") },
      "separator",
      { label: "Archiver", icon: "archive", run: this.mark({ archived: true }) },
      this.deletion(),
    ];
  }

  /** A right-click on a group's name: what the group is called and shows, then the same actions on all its threads. */
  wholeGroup() {
    const { id, name } = this.group;
    return [
      { title: `Groupe « ${name} »` },
      this.renamingOf(this.group),
      { label: "Icône", icon: iconOfGroup(id), value: "›", ...this.go("icon") },
      { label: "Dissoudre le groupe", hint: "Les threads restent dans la liste", icon: "split", run: (cx) => this.engine.act(cx, "group.leave", { threads: this.threads.map((thread) => thread.id) }) },
      "separator",
      ...this.several().filter((item) => item.label !== "Groupe"),
    ];
  }

  renamingOf({ id, name }) {
    return { label: "Renommer le groupe…", icon: "pencil", staysOpen: true, run: (cx) => this.askName("Nouveau nom du groupe", name, "Renommer", (text, cx) => this.engine.act(cx, "group.rename", { id, name: text }), cx) };
  }

  groupIcons() {
    const { id } = this.group;
    return [this.back(), "separator", ...GROUP_ICONS.map((name) => ({ label: GROUP_ICON_WORDS[name], icon: name, checked: iconOfGroup(id) === name, run: () => chooseGroupIcon(id, name) }))];
  }

  several() {
    const all = (test) => this.threads.every(test);
    return [
      { title: this.group ? `Ses ${this.threads.length} threads` : `${this.threads.length} threads sélectionnés` },
      all((one) => one.pinnedAt) ? { label: "Désépingler", icon: "pin-off", run: this.mark({ pinned: false }) } : { label: "Épingler", icon: "pin", run: this.mark({ pinned: true }) },
      all((one) => one.settledAt) ? { label: "Remettre dans les récents", icon: "undo-2", run: this.mark({ settled: false }) } : { label: "Classer", icon: "circle-check", run: this.mark({ settled: true }) },
      all((one) => one.snoozedUntil) ? { label: "Réveiller", icon: "alarm-clock-off", run: this.mark({ snoozedUntil: null }) } : { label: "Mettre en veille", icon: "alarm-clock", value: "›", ...this.go("snooze") },
      all((one) => one.unread) ? { label: "Marquer comme lus", icon: "message-circle", run: this.mark({ read: true }) } : { label: "Marquer comme non lus", icon: "message-circle", run: this.mark({ read: false }) },
      { label: "Groupe", icon: "layers", value: "›", ...this.go("group") },
      "separator",
      { label: "Archiver", icon: "archive", run: this.mark({ archived: true }) },
      this.deletion(),
    ];
  }

  deletion() {
    const asks = this.engine.shell?.settings.confirmDelete !== false;
    return { label: "Supprimer", icon: "trash-2", danger: true, ...(asks ? { value: "›", ...this.go("delete") } : { run: (cx) => deleteThreads(this.engine, cx, this.threads) }) };
  }

  confirmDelete() {
    return [
      { title: `Supprimer ${howMany(this.threads)} ?` },
      { label: "Supprimer pour de bon", detail: "La transcription de Claude reste sur le disque", icon: "trash-2", danger: true, run: (cx) => deleteThreads(this.engine, cx, this.threads) },
      { label: "Annuler", icon: "x", run: () => {} },
    ];
  }

  back() {
    return { label: "Retour", icon: "chevron-left", ...this.go(null) };
  }

  snooze() {
    return [this.back(), "separator",
      ...snoozeChoices(Date.now()).map((choice) => ({ label: choice.label, icon: "alarm-clock", run: this.mark({ snoozedUntil: choice.until }) })),
      { label: "Choisir une date…", icon: "calendar-clock", staysOpen: true, run: (cx) => this.askDate(cx) }];
  }

  copy() {
    const [thread] = this.threads;
    const entry = (label, glyph, text, what) => ({ label, icon: glyph, run: (cx) => copyText(cx, text, what) });
    return [this.back(), "separator",
      entry("Référence du thread", "link", referenceOf(thread), "Référence"),
      entry("Chemin du dossier", "folder", thread.folder, "Chemin"),
      thread.branch && entry("Nom de la branche", "git-branch", thread.branch, "Nom de branche"),
      entry("Identifiant de session", "hash", thread.id, "Identifiant"),
      thread.pullRequest && entry("Lien de la pull request", "git-pull-request", thread.pullRequest.url, "Lien")];
  }

  project(thread) { return this.engine.shell?.projects.find(({ id }) => id === thread.project) ?? null; }

  /** Another place in the list; its folder does not move. */
  move() {
    const [thread] = this.threads;
    const to = (project) => (cx) => this.engine.act(cx, "thread.move", { id: thread.id, project });
    return [this.back(), "separator",
      thread.movedFrom && { label: "Remettre dans le projet de son dossier", icon: "undo-2", run: to(null) },
      ...pickableProjects(this.engine.shell?.projects ?? []).filter(({ id, scratch }) => id !== thread.project && !scratch).map((project) => ({ label: project.name, icon: "folder", hint: project.folder, run: to(project.id) }))];
  }

  link() {
    const [thread] = this.threads;
    return [this.back(), "separator",
      { label: "Une issue…", icon: "circle-dot", staysOpen: true, run: (cx) => this.askNumber(thread, "Numéro de l'issue dans ce projet", "thread.linkIssue", cx) },
      { label: "Une pull request…", icon: "git-pull-request", staysOpen: true, run: (cx) => this.askNumber(thread, "Numéro de la pull request dans ce projet", "thread.linkPullRequest", cx) }];
  }

  watching({ id, watch, pullRequest }) {
    if (watch) return { label: `Ne plus surveiller #${watch.number}`, icon: "eye-off", run: (cx) => this.engine.act(cx, "thread.watch", { id, on: false }) };
    if (!pullRequest || !["open", "draft"].includes(pullRequest.state)) return null;
    return { label: `Surveiller #${pullRequest.number}`, hint: "Claude repart seul sur un check en échec, un commentaire ou un conflit", icon: "eye", run: (cx) => this.engine.act(cx, "thread.watch", { id, on: true }) };
  }

  groupOf(thread) {
    return this.engine.shell?.groups.find(({ id }) => id === thread.group) ?? null;
  }

  groupChoices() {
    const ids = this.threads.map(({ id }) => id);
    const act = (method, params) => (cx) => this.engine.act(cx, method, params);
    const own = this.threads.length === 1 ? this.groupOf(this.threads[0]) : null;
    const groups = this.engine.shell?.groups ?? [];
    return [this.back(), "separator",
      ...groups.map((group) => ({ label: group.name, icon: iconOfGroup(group.id), checked: this.threads.every((one) => one.group === group.id), run: act("group.join", { id: group.id, threads: ids }) })),
      { label: "Nouveau groupe…", icon: "plus", staysOpen: true, run: (cx) => this.askName("Nom du groupe", "", "Créer", (name, cx) => act("group.create", { name, threads: ids })(cx), cx) },
      own && this.renamingOf(own),
      this.threads.some((one) => one.group) && { label: "Retirer du groupe", icon: "x", run: act("group.leave", { threads: ids }) }];
  }

  // ── Asked in words ──────────────────────────────────────────────────────────────────────────

  ask(form, { value = "", placeholder }, cx) {
    this.form = form;
    this.field = InputState.new({ value, placeholder });
    this.field.on("change", (_event, cx) => cx.notify());
    this.field.on("submit", (_event, cx) => this.submitForm(cx));
    cx.timer.after(30, () => this.field.focus());
    cx.notify();
  }

  askDate(cx) {
    this.ask({
      question: "Réveiller quand ?", submitLabel: "Mettre en veille", read: (text) => parseWakeTime(text, Date.now()),
      hint: (text, until) => (until ? dateTime(until, Date.now()) : text ? "Je ne comprends pas cette date" : "2h, demain 14h30, lundi, 25/12 9:00"),
      submit: (until, cx) => markThreads(this.engine, cx, this.threads, { snoozedUntil: until }),
    }, { placeholder: "demain 14h30" }, cx);
  }

  askName(question, value, submitLabel, submit, cx) {
    this.ask({ question, submitLabel, read: (text) => text || null, hint: () => null, submit }, { value, placeholder: "Refonte de l'agenda" }, cx);
  }

  askNumber(thread, question, method, cx) {
    this.ask({
      question, submitLabel: "Lier", read: (text) => Number(text.match(/^#?(\d+)$/)?.[1]) || null, hint: () => null,
      submit: (number, cx) => this.engine.act(cx, method, { id: thread.id, number }),
    }, { placeholder: "#128" }, cx);
  }

  submitForm(cx) {
    const { form } = this;
    const value = form.read(this.field.value().trim());
    if (value === null) return;
    this.close(cx);
    form.submit(value, cx);
    cx.notify();
  }

  formSurface(id, t) {
    const { question, submitLabel, hint, read } = this.form;
    const written = this.field.value().trim();
    const value = read(written);
    const said = hint(written, value);
    return surface(id, t).w(WIDTH).child(v_flex().p(8).gap(8)
      .child(div().text_size(TEXT.note).text_color(t.muted).child(question))
      .child(h_flex().h(30).px(10).items_center().rounded(RADIUS.lg).border_1().border_color(t.primary).child(Input.new(this.field)))
      .when(said !== null, (el) => el.child(h_flex().gap(6).items_center().text_size(TEXT.note).text_color(value ? t.info : t.faint).child(icon("alarm-clock", 13)).child(said)))
      .child(h_flex().justify_end().gap(6)
        .child(button(`${id}-cancel`, "Annuler", "ghost", t, (cx) => this.close(cx), { height: 24 }))
        .child(button(`${id}-submit`, submitLabel, "primary", t, (cx) => this.submitForm(cx), { height: 24, disabled: value === null }))));
  }
}

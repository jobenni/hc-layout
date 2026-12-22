// Scheduled tasks: a message Claude gets at set times, in a new thread or in one already there. The list, its form, its history, and the
// offer to bring in the former layout's routines, which only a press on their button does.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify } from "herdr";
import { currentPlace, openThread } from "../client-navigation.js";
import { badge, button, emptyState, iconButton, label, notice, scrollArea, skeletonLine, toggle } from "../ui/controls.js";
import { modelName, until } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";
import { shownPage } from "./chat-panels.js";
import { ScheduleForm } from "./schedule-form.js";
import { momentLabel, runLabel, timingLabel } from "./schedule-model.js";
import { FORM_WIDTH, centered, confirmDialog, note, pageColumn, pageFrame, settingsGroup } from "./settings-page.js";

const CLOCK_MS = 30 * 1000;
const RUNS_SHOWN = 50;
const LIST_WIDTH = 860;

export class ScheduleScreen {
  constructor(engine) {
    this.engine = engine;
    this.form = null;
    /** The task whose runs show: { id, runs }, or null. */
    this.history = null;
    this.importable = [];
    this.openMenu = null;
    this.question = null;
    this.running = new Set();
  }

  init(cx) {
    this.engine.follow(cx, () => ["shell", "schedule"], (cx) => {
      const revision = this.engine.state.topics.schedule?.rev;
      if (revision === this.revision) return;
      this.revision = revision;
      this.loadImportable(cx);
      if (this.history) this.loadHistory(cx);
    });
    cx.timer.every(CLOCK_MS, (cx) => { if (shownPage() === "schedule") cx.notify(); });
  }

  command(name, cx) {
    if (name !== "schedule-new" || !this.engine.shell) return;
    this.openForm(null, cx);
  }

  get tasks() { return this.engine.topic("schedule")?.tasks ?? null; }

  loadImportable(cx) {
    this.engine.act(cx, "schedule.importable", {}, ({ routines }) => { this.importable = routines; });
  }

  loadHistory(cx) {
    const { id } = this.history;
    this.engine.act(cx, "schedule.history", { task: id, limit: RUNS_SHOWN }, ({ runs }) => { if (this.history?.id === id) this.history = { id, runs }; });
  }

  openForm(task, cx) {
    this.closeForm();
    const place = currentPlace();
    const project = place.kind === "thread" ? this.engine.shell.threads.find(({ id }) => id === place.id)?.project ?? null : place.kind === "new" ? place.project : null;
    this.history = null;
    this.form = new ScheduleForm(this.engine, { task, project, onDone: (cx) => { this.closeForm(); cx.notify(); } }, cx);
    cx.notify();
  }

  closeForm() {
    this.form?.release();
    this.form = null;
  }

  runNow(task, cx) {
    if (this.running.has(task.id)) return;
    this.running.add(task.id);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const { state } = await this.engine.rpc("schedule.run", { id: task.id });
        if (state.kind === "started") openThread(state.thread);
        else if (state.kind === "skipped") notify({ title: "Claude n'a pas été lancé", body: `La commande préalable a répondu ${state.exitCode}.`, level: "info" });
        else notify({ title: "La tâche n'a pas démarré", body: state.kind === "failed" ? state.error : "", level: "error" });
      } catch (error) {
        notify({ title: "La tâche n'a pas démarré", body: error.message, level: "error" });
      }
      this.running.delete(task.id);
      cx.notify();
    });
  }

  render() {
    const t = tokens();
    const root = (cx) => { this.closeForm(); this.history = null; cx.notify(); };
    const task = this.history ? this.tasks?.find(({ id }) => id === this.history.id) : null;
    const crumbs = this.form ? [{ label: this.form.task ? "Modifier la tâche" : "Nouvelle tâche", onRoot: root }] : task ? [{ label: task.title, onRoot: root }] : [];
    const controls = this.form || task ? [] : [button("new-task", "Nouvelle tâche", "primary", t, (cx) => this.openForm(null, cx), { icon: "plus", disabled: !this.engine.shell })];
    const content = this.form ? pageColumn(FORM_WIDTH).child(this.form.render(t)) : task ? this.runs(task, t) : this.list(t);
    return pageFrame("schedule", "Tâches planifiées", t, { crumbs, controls, body: scrollArea("schedule-body", v_flex().child(centered(content))) })
      .when(this.question !== null, (el) => el.child(confirmDialog(t, this.question, () => { this.question = null; })));
  }

  list(t) {
    const column = pageColumn(LIST_WIDTH);
    if (this.engine.problem !== null) column.child(notice("engine-problem", this.engine.problem, "warning", t));
    const { tasks } = this;
    if (!tasks) return column.child(v_flex().gap(24).children([220, 280, 180].map((width) => v_flex().gap(8).child(skeletonLine(width, t, 12)).child(skeletonLine(160, t)))));
    if (this.importable.length > 0) column.child(this.importOffer(t));
    if (tasks.length === 0) {
      return column.child(div().w_full().h(300).child(emptyState("no-task", "calendar-clock", "Aucune tâche planifiée", "Une tâche envoie un message à Claude à l'heure dite, dans un nouveau thread ou un thread existant, tant que le moteur tourne.", t, { action: button("first-task", "Nouvelle tâche", "outline", t, (cx) => this.openForm(null, cx), { icon: "plus", disabled: !this.engine.shell }) })));
    }
    const ordered = [...tasks].sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? "") || a.title.localeCompare(b.title, "fr"));
    const now = Date.now();
    return column.child(settingsGroup("tasks", "Tes tâches", t, { description: `Heures de ce Mac (${this.engine.topic("schedule").timeZone}). Un passage manqué pendant la veille se rattrape une fois, au réveil.`, rows: ordered.map((task) => this.row(task, now, t)) }));
  }

  row(task, now, t) {
    const project = this.engine.shell?.projects.find(({ id }) => id === task.project);
    const isPast = task.timing.kind === "once" && task.nextRunAt === null && task.lastRun !== null;
    const receiver = task.target.in === "thread" ? this.engine.shell?.threads.find(({ id }) => id === task.target.thread)?.title ?? "thread supprimé" : null;
    const next = isPast ? "Terminée" : !task.enabled || task.nextRunAt === null ? "Suspendue" : `${momentLabel(task.nextRunAt, now)}, dans ${until(task.nextRunAt, now)}`;
    const { lastRun } = task;
    const busy = this.running.has(task.id);
    const close = (cx) => { this.openMenu = null; cx.notify(); };
    const items = [
      { label: "Modifier", icon: "pencil", run: (cx) => this.openForm(task, cx) },
      { label: "Historique", icon: "history", run: (cx) => this.openHistory(task, cx) },
      "separator",
      { label: "Supprimer", icon: "trash-2", danger: true, run: () => { this.question = { title: `Supprimer « ${task.title} » ?`, body: "La tâche et son historique disparaissent. Les threads qu'elle a lancés restent.", confirm: "Supprimer", run: (cx) => this.engine.act(cx, "schedule.remove", { id: task.id }) }; } },
    ];
    return h_flex().id(`task-${task.id}`).w_full().px(16).py(12).gap(12).items_center().cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => this.openForm(task, cx))
      .child(v_flex().flex_1().min_w(0).gap(3).when(!task.enabled, (el) => el.opacity(0.65))
        .child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().font_medium().child(task.title)).when(task.importedFrom !== null, (el) => el.child(badge("Importée", t.muted))))
        .child(div().truncate().text_size(TEXT.note).text_color(t.muted).child([timingLabel(task.timing), project?.name ?? "Projet inconnu", receiver ? `dans « ${receiver} »` : null, task.gate ? "avec commande préalable" : null, task.model ? modelName(task.model, this.engine.shell?.models ?? []) : null].filter(Boolean).join(" · ")))
        .child(h_flex().gap(12).items_center().text_size(TEXT.note).text_color(t.faint).child(h_flex().gap(5).flex_none().items_center().child(icon("clock", 12)).child(next))
          .when(lastRun !== null, (el) => el.child(h_flex().gap(5).min_w(0).items_center().text_color(lastRun?.state.kind === "failed" ? t.error : t.faint).child(icon(lastRun?.state.kind === "failed" ? "circle-x" : "history", 12)).child(label(lastRun === null ? "" : `${momentLabel(lastRun.at, now)} : ${runLabel(lastRun).toLowerCase()}`))))))
      .when(lastRun?.state.kind === "started", (el) => el.child(iconButton(`last-${task.id}`, "message-square", "Ouvrir le dernier thread", t, () => openThread(lastRun.state.thread))))
      .child(busy ? h_flex().size(28).items_center().justify_center().child(spinner(14, t.info)) : iconButton(`run-${task.id}`, "play", "Lancer maintenant", t, (cx) => this.runNow(task, cx)))
      .child(popover(`task-menu-${task.id}`, iconButton(`more-${task.id}`, "ellipsis", "Autres actions", t, (cx) => { this.openMenu = this.openMenu === task.id ? null : task.id; cx.notify(); }), this.openMenu === task.id ? menuSurface(`task-items-${task.id}`, t, items, close, { width: 180 }) : null, close, { corner: "top_right" }))
      .child(toggle(`enable-${task.id}`, task.enabled, t, (cx) => this.engine.act(cx, "schedule.enable", { id: task.id, enabled: !task.enabled })));
  }

  openHistory(task, cx) {
    this.history = { id: task.id, runs: null };
    this.loadHistory(cx);
    cx.notify();
  }

  runs(task, t) {
    const { runs } = this.history;
    const column = pageColumn(LIST_WIDTH);
    const now = Date.now();
    if (runs === null) return column.child(skeletonLine(240, t, 12));
    if (runs.length === 0) return column.child(div().h(300).child(emptyState("no-past-run", "history", "Aucun passage", `Prochain : ${task.nextRunAt ? momentLabel(task.nextRunAt, now) : "aucun, la tâche est suspendue"}.`, t)));
    return column.child(settingsGroup("history", "Historique", t, { description: "Les 50 derniers passages. Une fois lancé, le travail se suit dans son thread.", rows: runs.map((run) => {
      const looks = { starting: null, started: ["circle-check", t.success], failed: ["circle-x", t.error], skipped: ["minus", t.muted] }[run.state.kind];
      return h_flex().id(`past-${run.id}`).w_full().min_h(52).px(16).py(10).gap(12).items_center()
        .child(looks === null ? spinner(15, t.info) : icon(looks[0], 15, looks[1]))
        .child(v_flex().flex_1().min_w(0).gap(2).child(div().child(momentLabel(run.at, now)))
          .child(div().whitespace_normal().text_size(TEXT.note).text_color(run.state.kind === "failed" ? t.error : t.muted).child(run.state.kind === "failed" ? run.state.error : runLabel(run))))
        .when(run.state.kind === "started", (el) => el.child(button(`open-${run.id}`, "Ouvrir le thread", "outline", t, () => openThread(run.state.thread), { height: 24 })));
    }) }));
  }

  importOffer(t) {
    return v_flex().id("import-offer").w_full().p(16).gap(12).rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card)
      .child(h_flex().gap(10).items_start().child(div().pt(2).child(icon("download", 15, t.muted)))
        .child(v_flex().flex_1().min_w(0).gap(2).child(div().font_medium().child("Routines de l'ancien layout")).child(note("Tu peux les reprendre ici. Une routine importée arrive suspendue : rien ne part avant que tu l'actives.", t))))
      .children(this.importable.map((routine) => h_flex().w_full().pl(25).gap(12).items_center()
        .child(v_flex().flex_1().min_w(0).gap(2).child(div().truncate().child(routine.title))
          .child(div().whitespace_normal().text_size(TEXT.note).text_color(routine.problem ? t.warning : t.muted).child(routine.problem ?? timingLabel(routine.draft.timing))))
        .when(routine.problem === null, (el) => el.child(button(`import-${routine.id}`, "Importer", "outline", t, (cx) => this.engine.act(cx, "schedule.save", routine.draft), { height: 24 })))));
  }
}

// The form of a scheduled task: what to send, where, with which model, and when, with the next times below.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Textarea, TextareaState } from "gpui-base";
import { pickFolder } from "herdr";
import { button, notice, segmented } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { modelName, tildePath } from "../ui/format.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { EFFORT_LABELS, RUNTIME_MODES } from "./composer-model.js";
import { TIMING_MODES, UNITS, WEEKDAYS, draftProblem, momentLabel, timingFields, timingOfFields } from "./schedule-model.js";
import { note, selectMenu, textAreaBox, textBox } from "./settings-page.js";
import { execHome } from "../client.js";

const PREVIEW_WAIT_MS = 300;
const DEFAULT = "default-choice";
const TARGETS = [{ id: "new", label: "Un nouveau thread" }, { id: "thread", label: "Un thread existant" }];
const PLACES = [{ id: "worktree", label: "Un worktree neuf" }, { id: "checkout", label: "Le checkout du projet" }, { id: "folder", label: "Un dossier précis" }];
const GATE_SECONDS = 60;
const THREADS_OFFERED = 60;
const INTERACTIONS = [{ id: "build", label: "Travailler" }, { id: "plan", label: "Proposer un plan" }];

export class ScheduleForm {
  /** `task`: the one to change, or null; `project`: chosen at first; onDone(cx) once saved or dropped. */
  constructor(engine, { task = null, project = null, onDone }, cx) {
    this.engine = engine;
    this.task = task;
    this.onDone = onDone;
    this.openMenu = null;
    this.problem = null;
    this.saving = false;
    this.preview = { times: [], problem: null };
    this.previewRound = 0;
    const { settings } = engine.shell;
    this.choices = {
      project: task?.project ?? project, model: task?.model ?? null, effort: task?.effort ?? null, runtimeMode: task?.runtimeMode ?? settings.defaultRuntimeMode,
      interactionMode: task?.interactionMode ?? "build", place: task?.workspace.in ?? "worktree",
      target: task?.target.in ?? "new", thread: task?.target.thread ?? null,
    };
    const timing = timingFields(task?.timing);
    this.timing = { mode: timing.mode, days: timing.days, unit: timing.unit };
    const field = (value, placeholder) => InputState.new({ value, placeholder });
    this.fields = {
      title: field(task?.title ?? "", "Par exemple : trier les nouvelles issues"), base: field(task?.workspace.base ?? "", "Branche par défaut"), folder: field(task?.workspace.folder ?? "", "/chemin/du/dossier"),
      time: field(timing.time, "09:00"), every: field(timing.every, "30"), once: field(timing.once, "demain 14h30"),
      gate: field(task?.gate?.command ?? "", "test -n \"$(git log --since=yesterday --oneline)\""), gateSeconds: field(String(task?.gate?.timeoutSeconds ?? GATE_SECONDS), String(GATE_SECONDS)),
      prompt: TextareaState.new({ value: task?.prompt ?? "", placeholder: "Que doit faire Claude à chaque passage ?", rows: 5 }), crons: TextareaState.new({ value: timing.crons, placeholder: "0 9 * * 1-5", rows: 2 }),
    };
    this.fields.prompt.set_auto_grow(5, 12);
    this.fields.crons.set_auto_grow(2, 6);
    for (const name of ["time", "every", "crons", "once"]) this.fields[name].on("change", (_event, cx) => this.showNextTimes(cx));
    this.showNextTimes(cx);
  }

  release() {
    for (const field of Object.values(this.fields)) field.release();
  }

  readTiming() {
    return timingOfFields({ ...this.timing, time: this.fields.time.value(), every: this.fields.every.value(), crons: this.fields.crons.value(), once: this.fields.once.value() });
  }

  choose(change, cx) {
    Object.assign(this.choices, change);
    this.problem = null;
    cx.notify();
  }

  chooseTiming(change, cx) {
    Object.assign(this.timing, change);
    this.showNextTimes(cx);
    cx.notify();
  }

  /** The engine works the times out: they are those it will keep. */
  showNextTimes(cx) {
    const round = ++this.previewRound;
    const { timing, problem } = this.readTiming();
    if (problem) {
      this.preview = { times: [], problem };
      cx.notify();
      return;
    }
    cx.spawn(async (cx) => {
      await cx.sleep(PREVIEW_WAIT_MS);
      if (round !== this.previewRound) return;
      const preview = await this.engine.rpc("schedule.preview", { timing }).then(({ times }) => ({ times, problem: null }), (error) => ({ times: [], problem: error.message }));
      if (round !== this.previewRound) return;
      this.preview = preview;
      cx.notify();
    });
  }

  draft() {
    const { project, model, effort, runtimeMode, interactionMode, place } = this.choices;
    const base = this.fields.base.value().trim();
    const workspace = { checkout: { in: "checkout" }, worktree: { in: "worktree", ...(base ? { base } : {}) }, folder: { in: "folder", folder: this.fields.folder.value().trim().replace(/^~(?=\/|$)/, execHome()) } }[place];
    const command = this.fields.gate.value().trim();
    const gate = command ? { command, timeoutSeconds: Number(this.fields.gateSeconds.value().trim()) } : null;
    const target = this.choices.target === "thread" ? { in: "thread", thread: this.choices.thread } : { in: "new" };
    return { target, gate, title: this.fields.title.value(), prompt: this.fields.prompt.value(), project, model, effort, runtimeMode, interactionMode, workspace, enabled: this.task?.enabled ?? true, importedFrom: this.task?.importedFrom ?? null };
  }

  save(cx) {
    const draft = this.draft();
    const { timing, problem } = this.readTiming();
    this.problem = draftProblem(draft) ?? problem;
    if (this.problem !== null || this.saving) return cx.notify();
    this.saving = true;
    /** A single date that has passed suspended the task: another date starts it again. */
    const hasNewDate = timing.kind === "once" && this.task?.timing.kind === "once" && this.task.nextRunAt === null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc("schedule.save", { ...draft, timing, enabled: hasNewDate || draft.enabled, ...(this.task ? { id: this.task.id } : {}) });
        this.onDone(cx);
      } catch (error) {
        this.problem = error.message;
      }
      this.saving = false;
      cx.notify();
    });
  }

  render(t) {
    const { shell } = this.engine;
    const { choices } = this;
    const projects = shell.projects.filter((project) => !project.hidden || project.id === choices.project).sort((a, b) => a.name.localeCompare(b.name, "fr"));
    const project = projects.find(({ id }) => id === choices.project);
    const account = shell.accounts.find(({ configDir }) => configDir === project?.configDir);
    const models = account?.models ?? shell.models;
    const model = models.find(({ id }) => id === choices.model);
    const efforts = model?.efforts ?? Object.keys(EFFORT_LABELS);
    const orDefault = (id) => (id === DEFAULT ? null : id);
    const field = (label, content, hint = null) => v_flex().flex_1().min_w(0).gap(6).child(div().text_size(TEXT.row).font_medium().child(label)).child(content).when(hint !== null, (el) => el.child(note(hint, t)));
    const pair = (...fields) => h_flex().w_full().gap(16).items_start().children(fields);
    const inThread = choices.target === "thread";
    const threads = shell.threads.filter((thread) => thread.project === choices.project && !thread.archivedAt).slice(0, THREADS_OFFERED);
    const chosen = shell.threads.find(({ id }) => id === choices.thread);
    const menu = (id, options, value, onPick) => selectMenu(this, id, options, value, t, onPick, { fill: true, width: 300, corner: "top_left" });
    return v_flex().w_full().gap(20)
      .child(field("Nom", textBox(this.fields.title, t)))
      .child(pair(
        field("Projet", menu("project", projects.map((one) => ({ id: one.id, label: one.name, detail: tildePath(one.folder, execHome()) })), choices.project, (id, cx) => this.choose({ project: id, thread: null }, cx))),
        field("Envoyer dans", menu("target", TARGETS, choices.target, (id, cx) => this.choose({ target: id }, cx))),
      ))
      .when(inThread, (el) => el.child(field("Thread", menu("thread", threads.map((thread) => ({ id: thread.id, label: thread.title, detail: thread.branch })), choices.thread === null ? null : chosen?.title ?? "Thread supprimé", (id, cx) => this.choose({ thread: id }, cx)), "Le message rejoint cette conversation, en file si Claude y travaille. Le modèle et les autorisations sont les siens.")))
      .when(!inThread, (el) => el.child(field("Espace de travail", menu("place", PLACES, choices.place, (id, cx) => this.choose({ place: id }, cx)))))
      .when(!inThread && choices.place === "worktree", (el) => el.child(field("Branche de départ", textBox(this.fields.base, t))))
      .when(!inThread && choices.place === "folder", (el) => el.child(field("Dossier", h_flex().gap(8).child(div().flex_1().min_w(0).child(textBox(this.fields.folder, t))).child(button("pick-folder", "Choisir…", "outline", t, (cx) => this.pickFolder(cx), { icon: "folder-open" })))))
      .child(field("Message", textAreaBox(Textarea.new(this.fields.prompt), t)))
      .when(!inThread, (el) => el.child(pair(
        field("Modèle", menu("model", [{ id: DEFAULT, label: "Modèle par défaut" }, ...models.map((one) => ({ id: one.id, label: one.name, detail: one.description }))], choices.model === null ? DEFAULT : model ? choices.model : modelName(choices.model, models), (id, cx) => this.choose({ model: orDefault(id) }, cx))),
        field("Effort", menu("effort", [{ id: DEFAULT, label: "Effort par défaut" }, ...efforts.map((id) => ({ id, label: EFFORT_LABELS[id] }))], choices.effort ?? DEFAULT, (id, cx) => this.choose({ effort: orDefault(id) }, cx))),
      )).child(pair(
        field("Autorisations", menu("mode", RUNTIME_MODES.map((mode) => ({ id: mode.id, label: mode.label, detail: mode.detail })), choices.runtimeMode, (id, cx) => this.choose({ runtimeMode: id }, cx)), choices.runtimeMode === "default" || choices.runtimeMode === "acceptEdits" ? "Le thread attendra ta réponse à chaque demande." : null),
        field("Façon de travailler", menu("interaction", INTERACTIONS, choices.interactionMode, (id, cx) => this.choose({ interactionMode: id }, cx))),
      )))
      .child(this.schedule(t))
      .child(field("Commande préalable, facultative", h_flex().w_full().gap(8).items_center().child(div().flex_1().min_w(0).child(textBox(this.fields.gate, t))).child(textBox(this.fields.gateSeconds, t, { width: 64 })).child(note("secondes au plus", t)),
        "Lancée dans le dossier avant Claude, qui ne démarre que si elle répond 0. Ce qu'elle écrit n'est montré à personne."))
      .when(this.problem !== null, (el) => el.child(notice("form-problem", this.problem, "error", t)))
      .child(h_flex().gap(8).justify_end()
        .child(button("form-cancel", "Annuler", "ghost", t, (cx) => this.onDone(cx)))
        .child(button("form-save", this.saving ? "Enregistrement…" : this.task ? "Enregistrer" : "Créer la tâche", "primary", t, (cx) => this.save(cx), { disabled: this.saving })));
  }

  schedule(t) {
    const { mode, days, unit } = this.timing;
    const { times, problem } = this.preview;
    const flip = (day) => (days.includes(day) ? days.filter((one) => one !== day) : [...days, day]);
    const fields = {
      once: () => v_flex().gap(6).child(textBox(this.fields.once, t, { width: 260 })).child(note("2h, demain 14h30, lundi, 25/12 9:00. La tâche se suspend ensuite.", t)),
      daily: () => h_flex().gap(12).items_center().flex_wrap()
        .child(textBox(this.fields.time, t, { width: 84 }))
        .child(h_flex().gap(4).children(WEEKDAYS.map(({ id, short, name }) => {
          const on = days.includes(id);
          return h_flex().id(`day-${id}`).h(32).w(46).items_center().justify_center().rounded(RADIUS.md).border_1().text_size(TEXT.note).cursor_pointer().tooltip(name)
            .border_color(on ? withAlpha(t.primary, 0.6) : t.border).bg(on ? withAlpha(t.primary, 0.18) : t.background).text_color(on ? t.foreground : t.muted).hover((s) => s.bg(on ? withAlpha(t.primary, 0.26) : t.hover))
            .on_click((_event, cx) => this.chooseTiming({ days: flip(id) }, cx)).child(short);
        }))),
      interval: () => h_flex().gap(8).items_center().child("Toutes les").child(textBox(this.fields.every, t, { width: 72 })).child(selectMenu(this, "unit", UNITS, unit, t, (id, cx) => this.chooseTiming({ unit: id }, cx), { width: 130, corner: "top_left" })),
      cron: () => v_flex().w_full().gap(6).child(textAreaBox(Textarea.new(this.fields.crons), t)).child(note("Une expression par ligne : minute, heure, jour du mois, mois, jour de la semaine.", t)),
    }[mode]();
    const now = Date.now();
    return v_flex().w_full().gap(12)
      .child(h_flex().items_center().justify_between().child(div().text_size(TEXT.row).font_medium().child("Horaire")).child(segmented("timing-mode", TIMING_MODES, mode, t, (id, cx) => this.chooseTiming({ mode: id }, cx))))
      .child(fields)
      .child(v_flex().w_full().px(12).py(10).gap(4).rounded(RADIUS.lg).bg(t.accent).text_size(TEXT.note)
        .child(div().text_color(problem ? t.error : t.muted).whitespace_normal().child(problem ?? "Prochains passages"))
        .children(times.map((time) => div().child(momentLabel(time, now)))));
  }

  pickFolder(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Choisir" });
      if (folder) this.fields.folder.set_value(folder);
      cx.notify();
    });
  }
}

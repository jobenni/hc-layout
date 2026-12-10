import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, TextView, Select, Popup } from "gpui-base";
import { props, theme, pickFolder, exec, checking, nextCommand, machines } from "herdr";
import { readStore, readAllStores, changeRoutines, changeRuns, syncStore, storeState, clockOf, blankRoutine, MODELS, EFFORTS, DEFAULT_KEPT_RUNS } from "./store.js";
import { PRESETS, WEEKDAYS, INTERVAL_MAX_MINUTES, describeSchedule, scheduleError, normalizeSchedule, timesOf, nextRunOf, formatWhen, formatDay, formatClock, formatDuration, startOfMinute } from "./schedule.js";
import { startRun, purgeOldRuns, focusRunTab, resumeInTab, closeRunTab, cleanWorktree, removeRunFiles } from "./runs.js";
import { screenTarget } from "./scheduler.js";
import { withAlpha, button, iconButton, toggle, segmented, pill, countPill, tile, notice, card, settingRow, groupLabel, emptyState } from "./kit.js";

const SPINNER = "mods/workspace-chrome/spinner.svg";
const CLOSE = "mods/pane/close.svg";
const BRANCH = "mods/workspace-chrome/git-branch.svg";
const CHEVRON_DOWN = "mods/workspace-chrome/chevron-down.svg";
const CHECK = "mods/workspace-chrome/check.svg";
const ICONS = {
  alert: "mods/benni-routines/icons/circle-alert.svg",
  calendar: "mods/benni-routines/icons/calendar.svg",
  clock: "mods/workspace-chrome/clock.svg",
  done: "mods/benni-routines/icons/circle-check.svg",
  failed: "mods/benni-routines/icons/circle-x.svg",
  missed: "mods/benni-routines/icons/circle-slash.svg",
  history: "mods/benni-routines/icons/history.svg",
  open: "mods/benni-routines/icons/external-link.svg",
  pen: "mods/benni-routines/icons/pen.svg",
  play: "mods/benni-routines/icons/play.svg",
  plus: "mods/benni-routines/icons/plus.svg",
  sparkles: "mods/benni-routines/icons/sparkles.svg",
  timer: "mods/benni-routines/icons/timer.svg",
  trash: "mods/benni-routines/icons/trash.svg",
};
const MONO = "JetBrains Mono";
const EFFORT_MOTION = { duration: 160, easing: "ease-out" };
const EFFORT_LABEL_WIDTH = 52;
const EFFORT_STOP_GAP = 60;
const EFFORT_WIDTH = EFFORT_LABEL_WIDTH + EFFORT_STOP_GAP * 5;
const EFFORT_TRACK_HEIGHT = 24;
const EFFORT_THUMB = 16;
const EFFORT_GROOVE = 6;
const EFFORT_DOT = 4;
const LIST_WIDTH = 340;
const STATUS_LABEL = { running: "En cours", done: "Terminé", failed: "Échec", missed: "Manqué" };
const EDITOR_TABS = [{ id: "general", label: "Général" }, { id: "schedule", label: "Planification" }, { id: "options", label: "Options" }];

const effortColor = (t, effort) => ({ low: t.ansi4, medium: t.ansi6, high: t.ansi2, xhigh: t.ansi3, max: t.ansi1 }[effort] ?? t.dim);
const statusColor = (t, status) => ({ running: t.working, done: t.ansi2, failed: t.ansi1, missed: t.dim }[status] ?? t.dim);
const firstLine = (text) => (text ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";

/** The Routines screen: a tab's only pane, routines on the left, their runs on the right. */
export class RoutinesScreen {
  init(cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    const target = props()?.target ?? null;
    this.machine = target?.machine ?? null; // whose routines and runs show: null is this computer
    const { routines, runs } = readStore(this.machine);
    const shownRun = runs.find((r) => r.id === target?.run);
    this.filter = routines.some((r) => r.id === target?.routine) ? target.routine : null;
    this.expandedRun = shownRun?.print ? shownRun.id : null;
    this.highlightedRun = shownRun?.id ?? null;
    this.editing = null;
    this.confirmingRunDelete = null;
    this.confirmingRoutineDelete = false;
    this.note = null;
    this.formError = "";
    this.busy = new Set();
    this.nameInput = InputState.new({ placeholder: "Revue des dépendances" });
    this.descriptionInput = InputState.new({ placeholder: "Ce que fait la routine (facultatif)" });
    this.promptInput = TextareaState.new({ placeholder: "Le message envoyé à Claude à chaque run", rows: 7 });
    this.timeInputs = [];
    this.everyInput = InputState.new({ placeholder: "30" });
    this.minuteInput = InputState.new({ placeholder: "0" });
    this.cronInput = InputState.new({ placeholder: "*/15 9-18 * * 1-5" });
    this.folderInput = InputState.new({ placeholder: "/chemin/du/projet" });
    this.keepInput = InputState.new({ placeholder: String(DEFAULT_KEPT_RUNS) });
    for (const input of [this.everyInput, this.minuteInput, this.cronInput]) input.on("change", (_e, cx) => cx.notify());
    this.effortLevel = 0; // index in EFFORTS
    this.draggingEffort = false;
    this.modelMenu = { open: false, highlighted: 0, trigger: cx.focus_handle(), list: cx.focus_handle() };
    if (checking()) return;
    // Shown copies of this mod all hear its commands: the scheduler shows the screen, the screen
    // follows a toast's run or a sidebar routine.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "open-target" || command === "open-run") this.showTarget(screenTarget(), cx);
      }
    });
    this.reload(cx);
  }

  reload(cx) {
    const machine = this.machine;
    cx.spawn(async (cx) => { await syncStore(machine); cx.notify(); });
  }

  // A run (a toast's), a routine (the sidebar's) or a machine's whole history.
  showTarget(target, cx) {
    if (!target) return;
    this.chooseMachine(target.machine, cx);
    const { routines, runs } = readStore(this.machine);
    this.editing = null;
    this.filter = routines.some((r) => r.id === target.routine) ? target.routine : null;
    const record = runs.find((r) => r.id === target.run);
    if (!record) { cx.notify(); return; }
    this.highlightedRun = record.id;
    if (record.print) this.expandedRun = record.id;
    cx.notify();
  }

  // This computer, then every machine Herdr knows or whose routines were read.
  machineChoices() {
    const names = new Set([...machines().map((m) => m.name).filter(Boolean), ...readAllStores().map(([machine]) => machine).filter(Boolean)]);
    if (this.machine) names.add(this.machine);
    return [null, ...[...names].sort()];
  }

  chooseMachine(machine, cx) {
    if (machine === this.machine) return;
    this.machine = machine;
    this.filter = null;
    this.editing = null;
    this.expandedRun = null;
    this.highlightedRun = null;
    this.confirmingRunDelete = null;
    this.note = null;
    this.reload(cx);
    cx.notify();
  }

  // Another machine's routines change only while it is connected and read; otherwise they show read only.
  reach() {
    const { state, error } = storeState(this.machine);
    const layout = this.machine ? machines().find((m) => m.name === this.machine)?.layout : "ready";
    if (layout === "ready" && state === "ready") return { writable: true, why: "" };
    const why = layout === "loading" ? "en chargement" : layout !== "ready" ? "injoignable" : state === "unknown" ? "en lecture…" : `lecture impossible (${error})`;
    return { writable: false, why: `${this.machine ?? "Cet ordinateur"} : ${why}. ${state === "unknown" ? "" : "Dernière copie connue, en lecture seule."}`.trim() };
  }

  /** Writes and reports a failure in the note line. */
  persist(promise, cx) {
    promise.catch((error) => { this.note = { text: `Enregistrement impossible : ${error?.message ?? error}`, error: true }; cx.notify(); });
  }

  onKey(event, cx) {
    if (event.key !== "escape") return;
    cx.stop_propagation();
    if (this.modelMenu.open) {
      this.closeModelMenu();
    } else if (this.confirmingRunDelete || this.confirmingRoutineDelete) {
      this.confirmingRunDelete = null;
      this.confirmingRoutineDelete = false;
    } else if (this.editing) {
      this.editing = null;
      this.handle.focus();
    }
    cx.notify();
  }

  // --- Editing ---------------------------------------------------------------------------------

  startEditing(routine, cx) {
    if (!this.reach().writable) return;
    const draft = routine ? JSON.parse(JSON.stringify(routine)) : blankRoutine();
    this.editing = { draft, isNew: !routine, tab: "general" };
    this.formError = "";
    this.confirmingRoutineDelete = false;
    this.nameInput.set_value(draft.name);
    this.descriptionInput.set_value(draft.description);
    this.promptInput.set_value(draft.prompt);
    this.showTimes(timesOf(draft.schedule).map((time) => time ?? "09:00"));
    this.everyInput.set_value(String(draft.schedule.every ?? 30));
    this.effortLevel = Math.max(0, EFFORTS.findIndex((e) => e.id === (draft.effort ?? "")));
    this.modelMenu.open = false;
    this.minuteInput.set_value(String(draft.schedule.minute ?? 0));
    this.cronInput.set_value(draft.schedule.cron ?? "");
    this.folderInput.set_value(draft.folder);
    this.keepInput.set_value(String(draft.keep ?? DEFAULT_KEPT_RUNS));
    this.nameInput.focus();
    cx.notify();
  }

  // One field per time; the fields are kept and reused, since an InputState is made outside render.
  showTimes(times) {
    while (this.timeInputs.length < times.length) {
      const input = InputState.new({ placeholder: "09:00" });
      input.on("change", (_e, cx) => cx.notify());
      this.timeInputs.push(input);
    }
    this.timeInputs.length = times.length;
    times.forEach((time, index) => this.timeInputs[index].set_value(time));
  }

  draftTimes() {
    return this.timeInputs.map((input) => input.value().trim());
  }

  addTime(cx) {
    const times = this.draftTimes();
    const last = /^(\d{1,2}):(\d{2})$/.exec(times[times.length - 1] ?? "");
    const next = last ? `${String((Number(last[1]) + 1) % 24).padStart(2, "0")}:${last[2]}` : "09:00";
    this.showTimes([...times, next]);
    this.timeInputs[this.timeInputs.length - 1].focus();
    cx.notify();
  }

  removeTime(index, cx) {
    this.showTimes(this.draftTimes().filter((_time, i) => i !== index));
    cx.notify();
  }

  draftEffort() {
    return EFFORTS[this.effortLevel]?.id ?? "";
  }

  draftSchedule() {
    const { schedule } = this.editing.draft;
    const times = this.draftTimes();
    return {
      ...schedule,
      every: Number(this.everyInput.value().trim() || 0),
      times,
      time: times[0] ?? "",
      minute: Number(this.minuteInput.value().trim() || 0),
      cron: this.cronInput.value().trim(),
    };
  }

  saveDraft(cx) {
    const draft = this.editing.draft;
    const routine = {
      ...draft,
      name: this.nameInput.value().trim(),
      description: this.descriptionInput.value().trim(),
      prompt: this.promptInput.value().trim(),
      folder: this.folderInput.value().trim().replace(/\/+$/, ""),
      schedule: this.draftSchedule(),
      effort: this.draftEffort(),
      keep: Math.max(1, Math.floor(Number(this.keepInput.value().trim() || DEFAULT_KEPT_RUNS)) || DEFAULT_KEPT_RUNS),
    };
    if (routine.print) routine.push = false;
    const problem = !routine.name ? "Donne un nom à la routine."
      : !routine.prompt ? "Écris le prompt."
      : !routine.folder ? "Choisis un répertoire."
      : scheduleError(routine.schedule) ? `Planification : ${scheduleError(routine.schedule)}.` : "";
    if (problem) {
      this.formError = problem;
      if (scheduleError(routine.schedule)) this.editing.tab = "schedule";
      cx.notify(); return;
    }
    const machine = this.machine;
    cx.spawn(async (cx) => {
      // The folder is on the routine's machine: checked there.
      const exists = await exec("test", ["-d", routine.folder], { on: machine }).then((r) => r.code === 0, () => null);
      if (exists === null) { this.formError = `${machine} ne répond pas : impossible de vérifier le répertoire.`; cx.notify(); return; }
      if (!exists) { this.formError = `Répertoire introuvable${machine ? ` sur ${machine}` : ""} : ${routine.folder}`; cx.notify(); return; }
      if (routine.worktree && (await exec("git", ["rev-parse", "--show-toplevel"], { cwd: routine.folder, on: machine })).code !== 0) {
        this.formError = "Worktree coché, mais ce répertoire n'est pas dans un dépôt git."; cx.notify(); return;
      }
      routine.schedule = normalizeSchedule(routine.schedule);
      // Saved during a minute it matches: that minute is not run late.
      routine.armedAt = startOfMinute(Date.now());
      try {
        await changeRoutines(machine, (store) => {
          const index = store.routines.findIndex((r) => r.id === routine.id);
          if (index >= 0) store.routines[index] = { ...routine, enabled: store.routines[index].enabled };
          else store.routines.push(routine);
        });
      } catch (error) {
        this.formError = `Enregistrement impossible : ${error?.message ?? error}`; cx.notify(); return;
      }
      this.editing = null;
      this.filter = routine.id;
      this.handle.focus();
      cx.notify();
    });
  }

  deleteRoutine(routineId, cx) {
    this.persist(changeRoutines(this.machine, (store) => { store.routines = store.routines.filter((r) => r.id !== routineId); }), cx);
    this.editing = null;
    this.confirmingRoutineDelete = false;
    if (this.filter === routineId) this.filter = null;
    this.handle.focus();
    cx.notify();
  }

  chooseFolder(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Choisir" });
      if (folder) { this.folderInput.set_value(folder); cx.notify(); }
    });
  }

  // --- Actions on routines and runs -----------------------------------------------------------

  setEnabled(routineId, enabled, cx) {
    if (!this.reach().writable) return;
    this.persist(changeRoutines(this.machine, (store) => {
      const routine = store.routines.find((r) => r.id === routineId);
      // Turned back on during a minute it matches: that minute is not run late.
      if (routine) { routine.enabled = enabled; if (enabled) routine.armedAt = startOfMinute(Date.now()); }
    }), cx);
    cx.notify();
  }

  launchNow(routine, cx) {
    if (!routine.enabled || this.busy.has(routine.id) || !this.reach().writable) return;
    const machine = this.machine;
    this.busy.add(routine.id);
    this.filter = routine.id;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await startRun(machine, routine, { manual: true });
        await purgeOldRuns(machine, routine);
      } catch (error) {
        this.note = { text: `Lancement impossible : ${error?.message ?? error}`, error: true };
      } finally {
        this.busy.delete(routine.id);
        cx.notify();
      }
    });
  }

  openRun(record, cx) {
    if (record.status === "missed") return;
    if (record.print) {
      this.expandedRun = this.expandedRun === record.id ? null : record.id;
      cx.notify();
      return;
    }
    this.goToTab(record, cx);
  }

  goToTab(record, cx) {
    if (!focusRunTab(this.machine, record)) { this.note = { text: "L'onglet de ce run est fermé.", error: true }; cx.notify(); }
  }

  resume(record, cx) {
    const machine = this.machine;
    cx.spawn(async (cx) => {
      const problem = await resumeInTab(machine, record);
      if (problem) { this.note = { text: `Reprise impossible : ${problem}`, error: true }; cx.notify(); }
    });
  }

  deleteRun(record, withWorktree, cx) {
    const machine = this.machine;
    this.confirmingRunDelete = null;
    closeRunTab(machine, record);
    this.persist(changeRuns(machine, (data) => { data.runs = data.runs.filter((r) => r.id !== record.id); }), cx);
    cx.notify();
    cx.spawn(async (cx) => {
      await removeRunFiles(machine, record).catch(() => {});
      if (!withWorktree || !record.worktree) return;
      try {
        const kept = await cleanWorktree(machine, record.worktree);
        this.note = kept
          ? { text: `Worktree gardé (${kept}) : ${record.worktree.path}`, error: true }
          : { text: `Worktree et branche ${record.worktree.branch} supprimés.`, error: false };
      } catch (error) {
        this.note = { text: `Nettoyage impossible : ${error?.message ?? error}`, error: true };
      }
      cx.notify();
    });
  }

  // --- Drawing ---------------------------------------------------------------------------------

  render(cx) {
    const t = theme();
    const { routines, runs } = readStore(this.machine);
    return this.view(routines, runs, t);
  }

  view(routines, runs, t) {
    const { writable, why } = this.reach();
    return v_flex().id("routines-screen").size_full().bg(t.canvas).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .child(this.toolbar(routines, writable, t))
      .when(!writable, (el) => el.child(div().flex_none().px(14).pt(12).child(notice("routines-read-only", why, t.ansi1, { icon: ICONS.alert }))))
      .child(h_flex().flex_1().min_h(0).p(14).gap(14).items_start()
        .child(this.routineList(routines, runs, t))
        .child(this.editing ? this.editor(t) : this.history(routines, runs, t)));
  }

  toolbar(routines, writable, t) {
    const enabled = routines.filter((r) => r.enabled);
    const machineClock = clockOf(this.machine);
    const nextRuns = machineClock ? enabled.map((r) => nextRunOf(r.schedule, machineClock)).filter(Boolean) : [];
    const soonest = nextRuns.length ? Math.min(...nextRuns) : null;
    const summary = [
      `${routines.length} routine${routines.length > 1 ? "s" : ""}`,
      `${enabled.length} active${enabled.length > 1 ? "s" : ""}`,
    ].join(" · ");
    return h_flex().id("routines-header").h(52).flex_none().px(14).gap(12).items_center().bg(t.background).border_b(1).border_color(t.border)
      .when(this.machineChoices().length > 1, (el) => el.child(this.machinePicker(t)))
      .child(h_flex().flex_1().min_w(0).gap(10).items_center()
        .child(div().flex_none().text_size(12).text_color(t.muted).child(summary))
        .when(soonest !== null, (el) => el.child(h_flex().min_w(0).gap(5).items_center().text_size(12).text_color(t.dim)
          .child(svg(ICONS.timer).size(12).flex_none())
          .child(div().min_w(0).truncate().child(`Prochaine exécution ${formatWhen(soonest)}`)))))
      .child(button("routine-new", "Nouvelle routine", "primary", t, (cx) => this.startEditing(null, cx), { icon: ICONS.plus, disabled: !writable }));
  }

  machinePicker(t) {
    const options = this.machineChoices().map((machine) => ({
      id: machine ?? "",
      label: machine ?? "Cet ordinateur",
      icon: `mods/workspace-chrome/${machine ? "server" : "monitor"}.svg`,
      dot: machine ? (machines().find((m) => m.name === machine)?.layout === "ready" ? t.ansi2 : t.dim) : null,
    }));
    return segmented("routines-machine", options, this.machine ?? "", t, (id, cx) => this.chooseMachine(id || null, cx));
  }

  routineList(routines, runs, t) {
    const all = this.filter === null;
    const allRuns = h_flex().id("routine-filter-all").h(34).px(10).gap(9).flex_none().items_center().rounded(8)
      .bg(all ? t.selected : withAlpha(t.selected, 0)).text_color(all ? t.foreground : t.muted)
      .when(!all, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { this.filter = null; cx.notify(); })
      .child(svg(ICONS.history).size(14).flex_none().text_color(all ? t.accent : t.dim))
      .child(div().flex_1().text_size(12.5).when(all, (el) => el.font_medium()).child("Tous les runs"))
      .child(countPill(runs.length, t));
    return v_flex().id("routine-list").w(LIST_WIDTH).h_full().min_h(0).flex_none().gap(8)
      .child(allRuns)
      .child(div().px(2).pt(4).child(groupLabel("Routines", t, { count: routines.length })))
      .child(v_flex().id("routine-cards").flex_1().min_h(0).overflow_y_scrollbar().pb(4).gap(8)
        .when(routines.length === 0, (el) => el.child(card("routine-empty", [emptyState("routine-none", ICONS.calendar, "Aucune routine",
          "Une routine lance Claude Code selon un planning, dans un onglet du space Routines.", t,
          { action: button("routine-new-empty", "Nouvelle routine", "plain", t, (cx) => this.startEditing(null, cx), { icon: ICONS.plus, disabled: !this.reach().writable }) })], t)))
        .children(routines.map((routine) => this.routineCard(routine, runs, t))));
  }

  routineCard(routine, runs, t) {
    const selected = this.filter === routine.id || this.editing?.draft.id === routine.id;
    const isRunning = runs.some((r) => r.routine === routine.id && r.status === "running");
    const machineClock = clockOf(this.machine);
    const next = routine.enabled && machineClock ? nextRunOf(routine.schedule, machineClock) : null;
    const model = MODELS.find((m) => m.id === routine.model)?.label;
    const launching = this.busy.has(routine.id);
    const tint = isRunning ? t.working : routine.enabled ? t.accent : t.dim;
    const mark = isRunning
      ? h_flex().size(32).flex_none().items_center().justify_center().rounded(9).bg(withAlpha(t.working, 0.12)).child(svg(SPINNER).size(15).text_color(t.working).spin(900))
      : tile(ICONS.calendar, tint, { size: 32 });
    return v_flex().id(`routine-${routine.id}`).flex_none().rounded(10).border_1().overflow_hidden()
      .border_color(selected ? t.accent : t.border).bg(selected ? withAlpha(t.accent, 0.06) : t.background)
      .cursor_pointer().hover((s) => s.border_color(selected ? t.accent : t.input))
      .on_click((_e, cx) => { this.filter = this.filter === routine.id ? null : routine.id; this.editing = null; cx.notify(); })
      .child(v_flex().p(12).gap(9)
        .child(h_flex().gap(10).items_center()
          .child(mark)
          .child(v_flex().flex_1().min_w(0).gap(1)
            .child(div().truncate().text_size(13).font_semibold().text_color(routine.enabled ? t.foreground : t.muted).child(routine.name))
            .child(div().truncate().text_size(11.5).text_color(t.dim).child(routine.description || firstLine(routine.prompt))))
          .child(toggle(`routine-enabled-${routine.id}`, routine.enabled, t, (cx) => this.setEnabled(routine.id, !routine.enabled, cx), { disabled: !this.reach().writable })))
        .child(h_flex().gap(5).flex_wrap().items_center()
          .child(h_flex().h(18).px(6).gap(4).flex_none().items_center().rounded(5).bg(t.hover).text_size(11).text_color(t.muted)
            .child(svg(ICONS.clock).size(10).flex_none())
            .child(describeSchedule(routine.schedule)))
          .child(pill(routine.print ? "-p" : "interactif", t.muted))
          .when(routine.worktree, (el) => el.child(pill("worktree", t.muted)))
          .when(Boolean(model), (el) => el.child(pill(model, t.muted)))))
      .child(h_flex().px(12).py(7).gap(8).items_center().border_t_1().border_color(t.border).bg(withAlpha(t.canvas, 0.5))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center().text_size(11).text_color(routine.enabled ? t.muted : t.dim)
          .when(routine.enabled && Boolean(next), (el) => el.child(svg(ICONS.timer).size(11).flex_none()))
          .child(div().min_w(0).truncate().child(!routine.enabled ? "Désactivée" : next ? `Prochaine : ${formatWhen(next)}` : "Pas de prochaine exécution")))
        .child(button(`routine-launch-${routine.id}`, launching ? "Lancement…" : "Lancer", "ghost", t, (cx) => this.launchNow(routine, cx),
          { icon: ICONS.play, disabled: !routine.enabled || launching, tooltip: routine.enabled ? "Lancer un run hors planning" : "Routine désactivée" }))
        .child(iconButton(`routine-edit-${routine.id}`, ICONS.pen, "Modifier", t, (cx) => this.startEditing(routine, cx), { disabled: !this.reach().writable })));
  }

  history(routines, runs, t) {
    const routine = routines.find((r) => r.id === this.filter);
    const shown = runs.filter((r) => !this.filter || r.routine === this.filter).sort((a, b) => b.startedAt - a.startedAt);
    const days = [];
    for (const record of shown) {
      const day = formatDay(record.startedAt);
      if (days[days.length - 1]?.day !== day) days.push({ day, records: [] });
      days[days.length - 1].records.push(record);
    }
    return v_flex().id("routine-history").flex_1().min_w(0).h_full().min_h(0).rounded(12).border_1().border_color(t.border).bg(t.background).overflow_hidden()
      .child(h_flex().flex_none().px(18).pt(14).pb(12).gap(10).items_center().border_b(1).border_color(t.border)
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(h_flex().gap(8).items_center()
            .child(div().text_size(14).font_semibold().child("Historique"))
            .child(countPill(shown.length, t)))
          .child(div().truncate().text_size(11.5).text_color(t.dim).child(routine ? routine.name : "Toutes les routines")))
        .when(Boolean(routine), (el) => el.child(button("routine-history-all", "Tous les runs", "ghost", t, (cx) => { this.filter = null; cx.notify(); }, { icon: ICONS.history }))))
      .when(Boolean(this.note), (el) => el.child(h_flex().id("routine-note").flex_none().px(14).pt(10).gap(6).items_center()
        .child(div().flex_1().min_w(0).child(notice("routine-note-text", this.note.text, this.note.error ? t.ansi1 : t.ansi2, { icon: this.note.error ? ICONS.alert : ICONS.done })))
        .child(iconButton("routine-note-close", CLOSE, "Fermer", t, (cx) => { this.note = null; cx.notify(); }, { size: 22 }))))
      .child(v_flex().id("run-rows").flex_1().min_h(0).overflow_y_scrollbar().px(10).pt(6).pb(12).gap(2)
        .when(shown.length === 0, (el) => el.child(emptyState("run-none", ICONS.history, routine ? "Aucun run pour cette routine." : "Aucun run.",
          routine ? "Lance-la maintenant, ou attends sa prochaine exécution." : "Les runs des routines s'afficheront ici, du plus récent au plus ancien.", t)))
        .children(days.map(({ day, records }, index) => v_flex().id(`run-day-${index}`).flex_none().gap(2)
          .child(div().px(8).pt(index ? 12 : 6).pb(4).child(groupLabel(day, t)))
          .children(records.map((record) => this.runRow(record, !routine, t))))));
  }

  statusMark(record, t) {
    if (record.status === "running") return svg(SPINNER).size(15).flex_none().text_color(t.working).spin(900);
    const icon = { done: ICONS.done, failed: ICONS.failed, missed: ICONS.missed }[record.status] ?? ICONS.missed;
    return svg(icon).size(15).flex_none().text_color(statusColor(t, record.status));
  }

  runRow(record, showRoutineName, t) {
    const expanded = this.expandedRun === record.id;
    const confirming = this.confirmingRunDelete === record.id;
    const ended = record.endedAt ?? (record.status === "running" ? Date.now() : null);
    const duration = record.status === "missed" ? "" : formatDuration((ended ?? record.startedAt) - record.startedAt);
    const detail = record.status === "missed"
      ? `${record.missed > 1 ? `${record.missed} exécutions manquées` : "Exécution manquée"} : Herdr était fermé`
      : record.error || firstLine(record.summary) || (record.status === "running" ? "En cours…" : "");
    const highlighted = this.highlightedRun === record.id;
    return h_flex().id(`run-${record.id}`).flex_none().px(10).py(8).gap(11).items_start().rounded(8)
      .when(highlighted || expanded, (el) => el.bg(t.selected))
      .when(record.status !== "missed", (el) => el.cursor_pointer().hover((s) => s.bg(highlighted || expanded ? t.selected : t.hover)))
      .tooltip(record.status === "missed" ? "" : record.print ? "Voir le résultat" : "Aller à l'onglet du run")
      .on_click((_e, cx) => this.openRun(record, cx))
      .child(div().id(`run-status-${record.id}`).pt(1).flex_none().tooltip(STATUS_LABEL[record.status] ?? record.status).child(this.statusMark(record, t)))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().h(18).gap(8).items_center()
          .child(div().flex_none().text_size(12.5).font_semibold().child(formatClock(record.startedAt)))
          .when(showRoutineName, (el) => el.child(div().min_w(0).truncate().text_size(12).text_color(t.muted).child(record.routineName)))
          .when(record.status !== "done", (el) => el.child(pill(STATUS_LABEL[record.status] ?? record.status, statusColor(t, record.status))))
          .when(record.print, (el) => el.child(pill("-p", t.muted)))
          .when(record.manual, (el) => el.child(pill("manuel", t.muted)))
          .when(Boolean(record.worktree), (el) => el.child(h_flex().flex_none().gap(3).items_center().max_w(220).text_size(11).text_color(t.dim)
            .child(svg(BRANCH).size(11).flex_none()).child(div().min_w(0).truncate().child(record.worktree.branch))))
          .child(div().flex_1())
          .when(Boolean(duration), (el) => el.child(div().flex_none().font_family(MONO).text_size(10.5).text_color(t.dim).child(duration)))
          .child(iconButton(`run-delete-${record.id}`, ICONS.trash, "Supprimer ce run", t,
            (cx) => { this.confirmingRunDelete = record.id; cx.notify(); }, { danger: true, size: 22 })))
        .when(Boolean(detail) && !expanded, (el) => el.child(div().w_full().truncate().text_size(11.5)
          .text_color(record.error ? t.ansi1 : t.muted).child(detail)))
        .when(expanded, (el) => el.child(this.runDetail(record, t)))
        .when(confirming, (el) => el.child(this.runDeleteConfirmation(record, t))));
  }

  runDetail(record, t) {
    const canResume = record.status !== "running" && Boolean(record.sessionId);
    return v_flex().pt(4).gap(8)
      .when(Boolean(record.error), (el) => el.child(notice(`run-error-${record.id}`, record.error, t.ansi1, { icon: ICONS.alert })))
      .child(v_flex().id(`run-summary-${record.id}`).px(14).py(12).rounded(8).bg(t.surface).border_1().border_color(t.border).text_size(12.5)
        .on_click((_e, cx) => cx.stop_propagation())
        .child(record.summary
          ? TextView.markdown(`run-md-${record.id}`, record.summary).selectable(true)
          : div().text_color(t.dim).child(record.status === "running" ? "Claude travaille ; le résumé arrivera à la fin." : "Pas de résumé.")))
      .child(h_flex().gap(6)
        .when(canResume, (el) => el.child(button(`run-resume-${record.id}`, "Ouvrir", "primary", t, (cx) => this.resume(record, cx),
          { icon: ICONS.open, tooltip: `claude --resume ${record.sessionId} dans l'onglet du run` })))
        .child(button(`run-tab-${record.id}`, "Voir l'onglet", "plain", t, (cx) => this.goToTab(record, cx))));
  }

  runDeleteConfirmation(record, t) {
    return v_flex().id(`run-confirm-${record.id}`).mt(6).p(12).gap(8).rounded(8).bg(withAlpha(t.ansi1, 0.06)).border_1().border_color(withAlpha(t.ansi1, 0.3)).text_size(12)
      .on_click((_e, cx) => cx.stop_propagation())
      .child(div().whitespace_normal().font_medium().child(record.status === "running" ? "Supprimer ce run ? Son onglet sera fermé et Claude arrêté." : "Supprimer ce run ? Son onglet sera fermé."))
      .when(Boolean(record.worktree), (el) => el.child(div().whitespace_normal().text_size(11).text_color(t.muted)
        .child(`Worktree ${record.worktree.branch} : il ne sera nettoyé que sans modification non commitée ni commit absent de origin.`)))
      .child(h_flex().gap(6).flex_wrap()
        .when(Boolean(record.worktree), (el) => el.child(button(`run-delete-clean-${record.id}`, "Supprimer et nettoyer le worktree", "danger", t, (cx) => this.deleteRun(record, true, cx))))
        .child(button(`run-delete-only-${record.id}`, record.worktree ? "Supprimer, garder le worktree" : "Supprimer", record.worktree ? "plain" : "danger", t, (cx) => this.deleteRun(record, false, cx)))
        .child(button(`run-delete-cancel-${record.id}`, "Annuler", "plain", t, (cx) => { this.confirmingRunDelete = null; cx.notify(); })));
  }

  // --- Editor ----------------------------------------------------------------------------------

  field(label, child, hint) {
    const t = theme();
    return v_flex().gap(6)
      .child(div().text_size(11.5).font_semibold().text_color(t.muted).child(label))
      .child(child)
      .when(Boolean(hint), (el) => el.child(div().whitespace_normal().text_size(11).text_color(t.dim).child(hint)));
  }

  input(state, t, width) {
    const el = Input.new(state).h(32).px(10).rounded(8).border_1().border_color(t.input).bg(t.surface).text_size(12.5).text_color(t.foreground);
    return width ? el.w(width).flex_none() : el.flex_1();
  }

  chips(idPrefix, options, chosen, onPick) {
    const t = theme();
    return h_flex().gap(6).flex_wrap().children(options.map((option) => {
      const on = option.id === chosen;
      return h_flex().id(`${idPrefix}-${option.id || "default"}`).h(28).px(12).flex_none().items_center().rounded_full().border_1()
        .border_color(on ? t.accent : t.border).bg(on ? withAlpha(t.accent, 0.12) : t.surface).text_size(12)
        .text_color(on ? t.foreground : t.muted).when(on, (el) => el.font_medium())
        .when(!on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click((_e, cx) => { onPick(option.id); cx.notify(); })
        .child(option.label);
    }));
  }

  optionRow(id, label, hint, on, onFlip, disabled = false) {
    const t = theme();
    return settingRow(`${id}-row`, label, hint, toggle(id, on, t, (cx) => { onFlip(); cx.notify(); }, { disabled }), t, { dimmed: disabled });
  }

  timesRow(t) {
    const removable = this.timeInputs.length > 1;
    return h_flex().gap(6).items_center().flex_wrap().text_size(12).text_color(t.muted).child("à")
      .children(this.timeInputs.map((input, index) => h_flex().h(32).flex_none().items_center().rounded(8).border_1().border_color(t.input).bg(t.surface)
        .child(Input.new(input).w(54).h_full().pl(10).font_family(MONO).text_size(12.5).text_color(t.foreground))
        .child(removable
          ? h_flex().id(`schedule-time-remove-${index}`).size(22).mr(4).items_center().justify_center().rounded(5).text_color(t.dim)
            .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.ansi1)).tooltip("Retirer cette heure")
            .on_click((_e, cx) => this.removeTime(index, cx))
            .child(svg(CLOSE).size(9))
          : div().w(10))))
      .child(button("schedule-time-add", "heure", "plain", t, (cx) => this.addTime(cx), { icon: ICONS.plus }));
  }

  scheduleEditor(t) {
    const draft = this.editing.draft;
    const schedule = this.draftSchedule();
    const problem = scheduleError(schedule);
    const machineClock = clockOf(this.machine);
    const next = problem || !machineClock ? null : nextRunOf(schedule, machineClock);
    const muted = () => h_flex().gap(8).items_center().text_size(12).text_color(t.muted);
    return v_flex().gap(14)
      .child(this.chips("schedule-kind", PRESETS, schedule.kind, (kind) => { draft.schedule.kind = kind; }))
      .when(schedule.kind === "interval", (el) => el.child(v_flex().gap(6)
        .child(muted().child("toutes les").child(this.input(this.everyInput, t, 64)).child("minutes"))
        .child(div().text_size(11).text_color(t.dim).child(`Comptées depuis minuit, de 1 à ${INTERVAL_MAX_MINUTES}.`))))
      .when(schedule.kind === "hourly", (el) => el.child(muted().child("à la minute").child(this.input(this.minuteInput, t, 60))))
      .when(schedule.kind === "daily" || schedule.kind === "weekdays", (el) => el.child(this.timesRow(t)))
      .when(schedule.kind === "weekly", (el) => el.child(v_flex().gap(10)
        .child(h_flex().child(segmented("schedule-day", WEEKDAYS.map((d) => ({ id: d.day, label: d.short, tooltip: d.long })), Number(schedule.weekday), t,
          (day, cx) => { draft.schedule.weekday = day; cx.notify(); })))
        .child(this.timesRow(t))))
      .when(schedule.kind === "cron", (el) => el.child(v_flex().gap(6)
        .child(h_flex().child(this.input(this.cronInput, t).font_family(MONO)))
        .child(div().text_size(11).text_color(t.dim).child("5 champs : minute heure jour mois jour-de-semaine. « * * * * * » : chaque minute."))))
      .child(problem
        ? notice("schedule-problem", `Planification invalide : ${problem}`, t.ansi1, { icon: ICONS.alert })
        : notice("schedule-next", next ? `Prochaine exécution : ${formatWhen(next)}` : "Aucune exécution dans les 5 ans", next ? t.accent : t.muted, { icon: ICONS.timer }));
  }

  openModelMenu(draft) {
    this.modelMenu.open = true;
    this.modelMenu.highlighted = Math.max(0, MODELS.findIndex((m) => m.id === draft.model));
    this.modelMenu.list.focus();
  }

  toggleModelMenu(draft, cx) {
    if (this.modelMenu.open) this.closeModelMenu();
    else this.openModelMenu(draft);
    cx.notify();
  }

  closeModelMenu() {
    this.modelMenu.open = false;
    this.modelMenu.trigger.focus();
  }

  pickModel(draft, id, cx) {
    draft.model = id;
    this.closeModelMenu();
    cx.notify();
  }

  onModelMenuKey(draft, event, cx) {
    const menu = this.modelMenu;
    const moveBy = { up: -1, down: 1 }[event.key];
    if (moveBy) menu.highlighted = (menu.highlighted + moveBy + MODELS.length) % MODELS.length;
    else if (event.key === "enter" || event.key === "space") { this.pickModel(draft, MODELS[menu.highlighted].id, cx); return; }
    else if (event.key === "escape") this.closeModelMenu();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  modelSelect(t, draft) {
    const menu = this.modelMenu;
    const chosen = MODELS.find((m) => m.id === draft.model);
    const trigger = h_flex().id("editor-model-trigger").h(32).w(170).px(10).gap(8).items_center().rounded(8).border_1()
      .border_color(menu.open ? t.accent : t.input).bg(t.surface).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); this.toggleModelMenu(draft, cx); })
      .child(svg(ICONS.sparkles).size(12).flex_none().text_color(chosen ? t.accent : t.dim))
      .child(div().flex_1().text_size(12.5).text_color(chosen ? t.foreground : t.dim).child(chosen?.label ?? draft.model ?? "Choisir"))
      .child(svg(CHEVRON_DOWN).size(12).text_color(t.dim));
    const list = v_flex().id("editor-model-list").role("list_box").track_focus(menu.list).on_key_down((e, cx) => this.onModelMenuKey(draft, e, cx))
      .w(170).mt(4).p(4).gap(2).rounded(8).border_1().border_color(t.border).bg(t.popover).shadow_lg()
      .children(MODELS.map((model, index) => h_flex().id(`editor-model-${model.id}`).role("list_box_option").h(28).px(8).gap(8).items_center().rounded(6)
        .when(index === menu.highlighted, (el) => el.bg(t.hover).aria_active_descendant())
        .text_size(12.5).text_color(model.id === draft.model ? t.foreground : t.muted).cursor_pointer()
        .on_mouse_move((_e, cx) => { if (menu.highlighted !== index) { menu.highlighted = index; cx.notify(); } })
        .on_click((_e, cx) => this.pickModel(draft, model.id, cx))
        .child(div().flex_1().child(model.label))
        .when(model.id === draft.model, (el) => el.child(svg(CHECK).size(12).text_color(t.accent)))));
    return Select.new("editor-model").accessibility_label("Modèle")
      .open(menu.open)
      .track_focus(menu.trigger)
      .content_focus_handle(menu.list)
      .on_open_change((open, cx) => { if (open) this.openModelMenu(draft); else menu.open = false; cx.notify(); })
      .child(Popup.new("editor-model-popup", trigger).anchor("top_left")
        .when(menu.open, (el) => el.content(list)));
  }

  // The stop nearest to `x` (pixels from the picker's left edge): the thumb only ever rests on a level.
  pointEffort(x, cx) {
    if (x === undefined) return;
    const level = Math.min(EFFORTS.length - 1, Math.max(0, Math.round((x - EFFORT_LABEL_WIDTH / 2) / EFFORT_STOP_GAP)));
    if (level !== this.effortLevel) { this.effortLevel = level; cx.notify(); }
  }

  effortPicker(t) {
    const level = this.effortLevel;
    const color = effortColor(t, EFFORTS[level]?.id);
    const stopX = (i) => EFFORT_LABEL_WIDTH / 2 + i * EFFORT_STOP_GAP;
    const grooveTop = (EFFORT_TRACK_HEIGHT - EFFORT_GROOVE) / 2;
    const track = div().relative().w_full().h(EFFORT_TRACK_HEIGHT)
      .child(div().absolute().left(stopX(0)).w(stopX(EFFORTS.length - 1) - stopX(0)).top(grooveTop).h(EFFORT_GROOVE).rounded(EFFORT_GROOVE / 2).bg(t.border))
      .child(div().id("editor-effort-fill").absolute().left(stopX(0)).w(stopX(level) - stopX(0)).top(grooveTop).h(EFFORT_GROOVE).rounded(EFFORT_GROOVE / 2).bg(color)
        .transition("width", EFFORT_MOTION))
      .children(EFFORTS.map((_option, i) => div().absolute().left(stopX(i) - EFFORT_DOT / 2).top((EFFORT_TRACK_HEIGHT - EFFORT_DOT) / 2)
        .size(EFFORT_DOT).rounded(EFFORT_DOT / 2).bg(i <= level ? t.background : t.dim)))
      .child(div().id("editor-effort-thumb").absolute().left(stopX(level) - EFFORT_THUMB / 2).top((EFFORT_TRACK_HEIGHT - EFFORT_THUMB) / 2)
        .size(EFFORT_THUMB).rounded(EFFORT_THUMB / 2).bg(t.background).border_2().border_color(color).shadow_sm()
        .transition("left", EFFORT_MOTION));
    return v_flex().id("editor-effort").w(EFFORT_WIDTH).gap(2).cursor_pointer()
      .on_mouse_down("left", (e, cx) => { this.draggingEffort = true; this.pointEffort(e.local_position?.x, cx); })
      .on_mouse_move((e, cx) => {
        if (!this.draggingEffort) return;
        if (e.pressed_button !== "left") { this.draggingEffort = false; return; }
        this.pointEffort(e.local_position.x, cx);
      })
      .on_window_mouse_up("left", () => { this.draggingEffort = false; })
      .child(track)
      .child(h_flex().children(EFFORTS.map((option, i) => div().w(EFFORT_LABEL_WIDTH).flex_none()
        .mr(i < EFFORTS.length - 1 ? EFFORT_STOP_GAP - EFFORT_LABEL_WIDTH : 0)
        .text_center().text_size(11)
        .text_color(i === level ? effortColor(t, option.id) : t.dim).when(i === level, (el) => el.font_semibold())
        .child(option.label))));
  }

  editorTabs(t) {
    return h_flex().flex_none().px(20).gap(20).border_b_1().border_color(t.border).children(EDITOR_TABS.map((tab) => {
      const on = tab.id === this.editing.tab;
      return div().id(`editor-tab-${tab.id}`).h(36).flex_none().flex().items_center().border_b_2().border_color(on ? t.accent : withAlpha(t.accent, 0))
        .text_size(12.5).when(on, (el) => el.font_semibold()).text_color(on ? t.foreground : t.muted).cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.editing.tab = tab.id; cx.notify(); })
        .child(tab.label);
    }));
  }

  editorFooter(draft, isNew, t) {
    if (this.confirmingRoutineDelete) {
      return h_flex().flex_none().px(20).py(12).gap(8).items_center().border_t_1().border_color(t.border).bg(withAlpha(t.ansi1, 0.06))
        .child(svg(ICONS.trash).size(14).flex_none().text_color(t.ansi1))
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(12).child(`Supprimer la routine « ${draft.name} » ? Ses runs restent dans l'historique.`))
        .child(button("editor-delete-cancel", "Annuler", "plain", t, (cx) => { this.confirmingRoutineDelete = false; cx.notify(); }))
        .child(button("editor-delete-confirm", "Supprimer", "danger", t, (cx) => this.deleteRoutine(draft.id, cx)));
    }
    return h_flex().flex_none().px(20).py(12).gap(8).items_center().border_t_1().border_color(t.border).bg(t.surface)
      .when(!isNew, (el) => el.child(button("editor-delete", "Supprimer la routine", "ghost", t, (cx) => { this.confirmingRoutineDelete = true; cx.notify(); }, { icon: ICONS.trash })))
      .child(div().flex_1())
      .child(button("editor-cancel", "Annuler", "plain", t, (cx) => { this.editing = null; this.handle.focus(); cx.notify(); }))
      .child(button("editor-save", "Enregistrer", "primary", t, (cx) => this.saveDraft(cx), { icon: CHECK }));
  }

  editor(t) {
    const { draft, isNew } = this.editing;
    return v_flex().id("routine-editor").flex_1().min_w(0).h_full().min_h(0).rounded(12).border_1().border_color(t.border).bg(t.background).overflow_hidden()
      .child(h_flex().flex_none().px(20).pt(16).pb(12).gap(12).items_center()
        .child(tile(isNew ? ICONS.plus : ICONS.pen, t.accent, { size: 32 }))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(15).font_semibold().child(isNew ? "Nouvelle routine" : `Modifier « ${draft.name} »`))
          .child(div().truncate().text_size(11.5).text_color(t.dim).child(this.machine ? `Sur ${this.machine}` : "Sur cet ordinateur")))
        .child(iconButton("editor-close", CLOSE, "Annuler", t, (cx) => { this.editing = null; this.handle.focus(); cx.notify(); })))
      .child(this.editorTabs(t))
      .child(v_flex().id("editor-body").flex_1().min_h(0).overflow_y_scrollbar().px(20).py(18).gap(18)
        .when(this.editing.tab === "general", (el) => el
          .child(h_flex().gap(12)
            .child(div().flex_1().child(this.field("Nom", h_flex().child(this.input(this.nameInput, t)))))
            .child(div().flex_1().child(this.field("Description", h_flex().child(this.input(this.descriptionInput, t))))))
          .child(this.field("Prompt", Textarea.new(this.promptInput).w_full().px(12).py(10).rounded(8).border_1().border_color(t.input)
            .bg(t.surface).text_size(12.5).text_color(t.foreground)))
          .child(this.field(this.machine ? `Répertoire sur ${this.machine}` : "Répertoire", h_flex().gap(6).child(this.input(this.folderInput, t))
            // The system's folder picker only sees this computer: another machine's folder is typed, then checked there.
            .when(!this.machine, (el) => el.child(button("editor-pick-folder", "Choisir…", "plain", t, (cx) => this.chooseFolder(cx)))),
            draft.worktree ? "Chaque run part d'un nouveau worktree de ce dépôt, sur une branche routine-…" : "La session tourne dans ce répertoire tel quel."))
          .child(h_flex().gap(28).items_start().flex_wrap()
            .child(this.field("Modèle", this.modelSelect(t, draft)))
            .child(this.field("Effort", this.effortPicker(t), "« Défaut » laisse --effort de côté."))))
        .when(this.editing.tab === "schedule", (el) => el.child(this.field("Planification", this.scheduleEditor(t))))
        .when(this.editing.tab === "options", (el) => el
          .child(card("editor-options", [
            this.optionRow("editor-worktree", "Worktree", "Un nouveau worktree par run, basé sur origin/HEAD.", draft.worktree, () => { draft.worktree = !draft.worktree; }),
            this.optionRow("editor-print", "Mode -p", "claude -p : non interactif, cet écran lit sa sortie ; « Ouvrir » reprend la conversation.", draft.print, () => { draft.print = !draft.print; }),
            this.optionRow("editor-toast", "Toast à la fin", "Une notification Herdr quand le run se termine ou échoue.", draft.toast, () => { draft.toast = !draft.toast; }),
            this.optionRow("editor-push", "Push Claude",
              draft.print ? "Nécessite le mode interactif (Remote Control)." : "Lance Claude avec Remote Control et lui demande un push de résumé sur le téléphone à la fin.",
              draft.push && !draft.print, () => { draft.push = !draft.push; }, draft.print),
          ], t))
          .child(this.field("Runs gardés", h_flex().child(this.input(this.keepInput, t, 70)), "Au-delà, le plus ancien est purgé : onglet fermé, entrée retirée, worktree nettoyé s'il est propre.")))
        .when(Boolean(this.formError), (el) => el.child(notice("editor-error", this.formError, t.ansi1, { icon: ICONS.alert }))))
      .child(this.editorFooter(draft, isNew, t));
  }

  // Under `herdr-app check`: the list with its history (a run open, another being deleted), each editor tab, and the empty screen.
  checkViews(t) {
    const now = Date.now();
    const routines = [
      { ...blankRoutine(), id: "rt-a", name: "Revue des dépendances", description: "Met à jour les paquets", prompt: "Revois les dépendances", folder: "/repo", worktree: true, model: "opus" },
      { ...blankRoutine(), id: "rt-b", name: "Digest", prompt: "Résume la journée", folder: "/repo", print: true, enabled: false },
    ];
    const runs = [
      { id: "run-1", routine: "rt-a", routineName: "Revue des dépendances", status: "running", startedAt: now - 60000, print: false, manual: true, worktree: { branch: "routine-revue-20261210-0900", path: "/wt" } },
      { id: "run-2", routine: "rt-b", routineName: "Digest", status: "done", startedAt: now - 86400000, endedAt: now - 86380000, print: true, summary: "## Résumé\nTout va bien.", sessionId: "s1" },
      { id: "run-3", routine: "rt-a", routineName: "Revue des dépendances", status: "failed", startedAt: now - 2 * 86400000, endedAt: now - 2 * 86400000 + 5000, error: "Répertoire introuvable" },
      { id: "run-4", routine: "rt-b", routineName: "Digest", status: "missed", startedAt: now - 3 * 86400000, missed: 2 },
    ];
    const views = [];
    this.expandedRun = "run-2";
    this.confirmingRunDelete = "run-1";
    this.note = { text: "Worktree et branche routine-x supprimés.", error: false };
    views.push(this.view(routines, runs, t));
    this.expandedRun = null;
    this.confirmingRunDelete = null;
    this.note = null;
    for (const tab of EDITOR_TABS) {
      this.editing = { draft: routines[0], isNew: false, tab: tab.id };
      this.formError = tab.id === "options" ? "Écris le prompt." : "";
      views.push(this.view(routines, runs, t));
    }
    this.editing = { draft: { ...routines[0], schedule: { ...routines[0].schedule, kind: "weekly" } }, isNew: true, tab: "schedule" };
    this.confirmingRoutineDelete = true;
    views.push(this.view(routines, runs, t));
    this.editing = null;
    this.confirmingRoutineDelete = false;
    this.filter = "rt-a";
    views.push(this.view(routines, [], t));
    this.filter = null;
    views.push(this.view([], [], t));
    return v_flex().w(1100).children(views.map((view) => div().h(720).flex_none().child(view)));
  }
}

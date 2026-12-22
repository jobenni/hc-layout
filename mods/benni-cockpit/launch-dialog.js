import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { theme, shared, setShared, props, closeOverlay, openOverlay, run, focused, spaces, panes, machines, window, appHome, checking } from "herdr";
import { machineOfKey } from "./machine-files.js";
import { projectsCache, PROJECTS_FILE } from "./projects-store.js";
import { repoOn } from "./projects.js";
import { tasksCache, changeTasks } from "./tasks-store.js";
import { createTask } from "./tasks.js";
import { topOfGroup, writeFailureText } from "./tasks-view.js";
import { addRequest } from "./task-operations.js";
import { randomUuid, worktreeFolder, LAUNCH_MODELS, LAUNCH_EFFORTS, claudeChoice } from "./launch-plan.js";
import { checkout, localBranches, folderExists } from "./git-ops.js";
import { REQUESTS_KEY, LAUNCHES_KEY, LAUNCH_SHOWN_KEY, worktreesDirectory, repoNameOf } from "./launcher.js";
import {
  projectChoices, machinesOf, initialChoice, usesWorktree, LAUNCH_SKILLS, launchPreview, launchProblems, launchRequest, launchChecklist, retryRequest, initialBrief, machineLabel,
} from "./launch-form.js";
import { ICONS, scrollBody } from "./ui.js";
import { withAlpha, button, iconButton, segmented, notice } from "./kit.js";
import { LAUNCH_TARGET_KEY, LAUNCH_DIALOG } from "./launch-open.js";
import { launchSample } from "./check-sample.js";


const FOLDER_CHECK_DELAY_MS = 300;
const PROGRESS_LOOK_MS = 300;
const FOCUS_AGAIN_MS = 600;
const LABEL_WIDTH = 64;
const SUMMARY_INSET = 80; // where a summary line's value starts: its icon, gap, label and gap
const MONO = "JetBrains Mono";
const CLAUDE_ORANGE = "#d97757";
const LAUNCH_ICONS = {
  claude: "mods/benni-cockpit/icons/claude.svg",
  folder: "mods/benni-cockpit/icons/folder.svg",
  sparkles: "mods/benni-cockpit/icons/sparkles.svg",
  title: "mods/benni-cockpit/icons/type.svg",
  keyboard: "mods/benni-cockpit/icons/keyboard.svg",
  alert: "mods/benni-cockpit/icons/circle-alert.svg",
  refresh: "mods/benni-cockpit/icons/refresh.svg",
};
const BRIEF_ROWS = 5;

const SETTINGS_SECTION_KEY = "benni.settings.section";
const placeKey = (project, machine) => `${project.id}|${repoOn(project, machine).path ?? ""}|${machine}`;

const machineReady = (machineKey) => {
  const entry = machines().find((machine) => (machine.name ?? "") === machineKey);
  return entry ? entry.layout === "ready" : machineKey === "";
};

function focusedPlace() {
  const now = focused();
  const space = spaces().find((candidate) => candidate.id === now?.space);
  const pane = now?.pane ? panes().find((candidate) => candidate.pane === now.pane) : null;
  return { machine: space?.machine ?? "", folder: pane?.cwd ?? now?.cwd ?? space?.folder ?? null };
}

/**
 * « + Claude » (role "launch", a 600 by 640 dialog): a project, its machine, worktree or in place,
 * Claude's model and effort, a skill to put before the first message, one field, the title, branch and
 * folder derived from it, then Lancer, which leaves a launch request for the worker and follows
 * its checklist (shared "benni.cockpit.launches") until Claude shows. Closing it never stops a
 * launch. What to prefill comes once through shared("benni.cockpit.launchTarget").
 */
export class LaunchDialog {
  init(cx) {
    const sample = checking() ? launchSample() : null;
    this.sample = sample;
    this.target = sample ? sample.target : shared(LAUNCH_TARGET_KEY) ?? null;
    if (!sample && this.target) setShared(LAUNCH_TARGET_KEY, null);
    this.task = Number.isInteger(this.target?.taskId)
      ? (tasksCache()[this.target.machine ?? ""]?.tasks ?? []).find((task) => task.id === this.target.taskId) ?? null
      : null;
    const draft = this.target ? "" : localStorage.getItem("launch.draft") ?? "";
    this.brief = initialBrief({ target: this.target, task: this.task, draft });
    this.choice = null; // { projectId, machine, machineLocked } once projects are known
    this.branchEdit = null; // the branch typed by hand, or null while it follows the title
    this.worktreeChoice = null; // true or false once chosen here, null while it follows the project
    this.skill = LAUNCH_SKILLS.includes(this.task?.skill) ? this.task.skill : ""; // one of LAUNCH_SKILLS, or "" for none
    // Claude's model and effort ("" its default): the task's own, kept by its launch or « Ajouter à faire », else the last ones chosen here.
    const lastChoice = {
      model: this.task?.model ?? localStorage.getItem("launch.model"),
      effort: this.task?.effort ?? localStorage.getItem("launch.effort"),
    };
    ({ model: this.model, effort: this.effort } = claudeChoice(sample ? { model: "opus", effort: "high" } : lastChoice));
    this.place = null; // { key, state, worktreesDirectory, repoName, branches, error } of the chosen repo
    this.folders = new Map(); // folder -> exists, as the machine said
    this.folderWanted = null;
    this.phase = "form"; // form, launching
    this.request = null;
    this.watch = null;
    this.addError = "";
    this.field = TextareaState.new({ value: this.brief, rows: BRIEF_ROWS });
    this.field.set_rows(BRIEF_ROWS);
    this.fieldFocused = false;
    this.field.on("change", (_e, cx) => {
      this.brief = this.field.value();
      if (!this.target) localStorage.setItem("launch.draft", this.brief);
      cx.notify();
    });
    this.field.on("focus", (_e, cx) => { this.fieldFocused = true; cx.notify(); });
    this.field.on("blur", (_e, cx) => { this.fieldFocused = false; cx.notify(); });
    this.field.on("submit", (event, cx) => { if (event?.secondary) this.launch(cx); });
    this.branchInput = InputState.new({});
    this.branchInput.on("change", (_e, cx) => { this.branchEdit = this.branchInput.value(); cx.notify(); });
    this.branchInput.on("focus", (_e, cx) => { this.branchFocused = true; cx.notify(); });
    this.branchInput.on("blur", (_e, cx) => { this.branchFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    if (sample) return;
    this.field.focus();
    cx.timer.after(FOCUS_AGAIN_MS, () => { if (this.phase === "form") this.field.focus(); });
  }

  // Herdr closes the dialog (Esc, ×, a click beside it): a launch it showed now toasts if it fails.
  async close() {
    if (this.request && shared(LAUNCH_SHOWN_KEY) === this.request.id) setShared(LAUNCH_SHOWN_KEY, null);
    this.watch?.cancel();
  }

  closeDialog() {
    if (checking()) return;
    closeOverlay(props().overlay);
  }

  projectsEntry() {
    return this.sample ? this.sample.projects : projectsCache()[""] ?? null;
  }

  choices() {
    return projectChoices(this.projectsEntry()?.projects ?? [], this.target);
  }

  // The project and machine shown: the first choice made once projects are known, then Johan's.
  chosen(choices) {
    if (!this.choice && choices.length > 0) {
      this.choice = initialChoice(choices, {
        target: this.target, task: this.task, focused: this.sample ? this.sample.focused : focusedPlace(),
        lastProjectId: localStorage.getItem("launch.project"),
      });
    }
    const project = choices.find((candidate) => candidate.id === this.choice?.projectId) ?? choices[0] ?? null;
    return { project, machine: this.choice?.machine ?? "" };
  }

  choose(projectId, cx) {
    const project = this.choices().find((candidate) => candidate.id === projectId);
    if (!project) return;
    const machines = machinesOf(project);
    const machine = this.choice?.machineLocked || machines.includes(this.choice?.machine) ? this.choice.machine : machines[0] ?? "";
    this.choice = { ...this.choice, projectId, machine };
    this.worktreeChoice = null;
    cx.notify();
  }

  chooseMachine(machine, cx) {
    this.choice = { ...this.choice, machine };
    cx.notify();
  }

  // The chosen repo's main checkout, its branches and Herdr's worktrees folder, read on its machine.
  loadPlace(project, machine, cx) {
    const repo = repoOn(project, machine);
    const key = placeKey(project, machine);
    if (this.place?.key === key || this.sample || !repo.path || !usesWorktree(project, this.worktreeChoice) || !machineReady(machine)) return;
    this.place = { key, state: "loading" };
    const on = machineOfKey(machine);
    cx.spawn(async (cx) => {
      let place;
      try {
        const main = (await checkout(repo.path, on)).main;
        const [directory, branches] = await Promise.all([worktreesDirectory(on), localBranches(main, on)]);
        place = { key, state: "ready", worktreesDirectory: directory, repoName: repoNameOf(main), branches };
      } catch (error) {
        place = { key, state: "failed", error: String(error?.message ?? error) };
      }
      if (this.place?.key === key) { this.place = place; cx.notify(); }
    });
  }

  checkFolder(folder, machine, cx) {
    if (!folder || this.sample || this.folders.has(folder) || this.folderWanted === folder) return;
    this.folderWanted = folder;
    cx.timer.after(FOLDER_CHECK_DELAY_MS, (cx) => {
      if (this.folderWanted !== folder) return;
      cx.spawn(async (cx) => {
        try {
          this.folders.set(folder, await folderExists(folder, machineOfKey(machine)));
        } catch {
          this.folders.set(folder, false);
        }
        if (this.folderWanted === folder) this.folderWanted = null;
        cx.notify();
      });
    });
  }

  // Everything the form shows and sends, from the chosen project, the machine and the field.
  form(cx) {
    const choices = this.choices();
    const { project, machine } = this.chosen(choices);
    if (!project) return { choices, project: null };
    if (cx) this.loadPlace(project, machine, cx);
    const current = this.place?.key === placeKey(project, machine) ? this.place : null;
    const place = this.sample ? this.sample.place : current?.state === "ready" ? current : null;
    // The task's branch when its folder is that branch's worktree here: an earlier launch made it, the worker takes it up again.
    const taskRoot = this.task?.branch && place ? worktreeFolder(place.worktreesDirectory, place.repoName, this.task.branch) : null;
    const taskBranch = taskRoot && (this.task.folder === taskRoot || this.task.folder?.startsWith(`${taskRoot}/`)) ? this.task.branch : "";
    const preview = launchPreview({
      project, machine, brief: this.brief, taskTitle: this.task?.title ?? "", taskBranch, issue: this.target?.issue ?? null, branchEdit: this.branchEdit, worktree: this.worktreeChoice,
      worktreesDirectory: place?.worktreesDirectory ?? null, repoName: place?.repoName ?? null,
    });
    if (cx && preview.folder) this.checkFolder(preview.folder, machine, cx);
    const offline = !this.sample && !machineReady(machine);
    const problems = launchProblems({
      brief: this.brief, preview,
      branchExists: Boolean(preview.branch && place?.branches?.has(preview.branch)),
      folderExists: this.sample ? this.sample.folderExists : this.folders.get(preview.folder) === true,
    });
    const lines = [...problems.lines];
    if (offline) lines.unshift({ row: "project", text: `${machineLabel(machine)} est hors ligne`, tone: "ansi1" });
    if (current?.state === "failed") lines.push({ row: "folder", text: current.error, tone: "ansi1" });
    return { choices, project, machine, preview, lines, canLaunch: problems.canLaunch && !offline };
  }

  launch(cx) {
    if (this.phase !== "form" || this.sample) return;
    const form = this.form(null);
    if (!form.project || !form.canLaunch) return;
    const request = launchRequest({
      id: randomUuid(), project: form.project, machine: form.machine, brief: this.brief, preview: form.preview, skill: this.skill,
      model: this.model, effort: this.effort, taskId: this.task?.id ?? null, issue: this.target?.issue ?? null,
    });
    if (!form.project.adHoc) localStorage.setItem("launch.project", form.project.id);
    localStorage.setItem("launch.model", this.model);
    localStorage.setItem("launch.effort", this.effort);
    localStorage.removeItem("launch.draft");
    this.send(request, cx);
  }

  // The dialog says it shows the request before the worker can fail it, so that failure never toasts.
  send(request, cx) {
    this.request = request;
    this.phase = "launching";
    this.field.blur();
    setShared(LAUNCH_SHOWN_KEY, request.id);
    setShared(REQUESTS_KEY, addRequest(shared(REQUESTS_KEY), request, Date.now()));
    run("benni-cockpit.launch-now");
    this.watch?.cancel();
    this.watch = cx.timer.every(PROGRESS_LOOK_MS, () => {
      const entry = this.progress();
      if (entry?.state === "done") {
        this.watch.cancel();
        this.closeDialog();
      }
    });
    cx.notify();
  }

  retry(entry, cx) {
    this.send(retryRequest(this.request, entry, randomUuid()), cx);
  }

  progress() {
    if (this.sample) return null;
    return this.request ? shared(LAUNCHES_KEY)?.[this.request.id] ?? null : null;
  }

  addTodo(cx) {
    const form = this.form(null);
    if (!form.project || !form.preview.title || this.sample) return;
    const machine = form.machine;
    const brief = this.brief.trim();
    this.addError = "";
    cx.spawn(async (cx) => {
      const now = new Date().toISOString();
      try {
        await changeTasks(machineOfKey(machine), (file) => createTask(file, {
          title: form.preview.title, brief, status: "todo", project: form.project.adHoc ? "" : form.project.id, machine, now,
          model: this.model, effort: this.effort, skill: this.skill,
          order: topOfGroup(tasksCache(), machine, file, "todo"),
        }).file, now);
        localStorage.setItem("launch.model", this.model);
        localStorage.setItem("launch.effort", this.effort);
        localStorage.removeItem("launch.draft");
        this.closeDialog();
      } catch (error) {
        this.addError = writeFailureText(String(error?.message ?? error), "Tâche non créée");
        cx.notify();
      }
    });
  }

  onKey(event, cx) {
    if (event.keystroke === "cmd-enter" && this.phase === "form") {
      cx.stop_propagation();
      this.launch(cx);
    }
  }

  label(text, t) {
    return div().w(LABEL_WIDTH).flex_none().pt(5).text_size(11.5).font_medium().text_color(t.muted).child(text);
  }

  // A form line: its label on the left, the control filling the rest.
  formRow(label, control, t) {
    return h_flex().w_full().gap(10).items_start().child(this.label(label, t)).child(div().flex_1().min_w(0).child(control));
  }

  chip(id, text, t, { chosen, disabled = false, tooltip = null, icon = null, onPress }) {
    return h_flex().id(id).h(26).px(10).gap(6).flex_none().items_center().rounded_full().border_1().text_size(12)
      .border_color(chosen ? t.accent : t.border).bg(chosen ? withAlpha(t.accent, 0.12) : t.surface).text_color(chosen ? t.foreground : t.muted)
      .when(chosen, (el) => el.font_medium())
      .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled && !chosen, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).active((s) => s.bg(t.selected)))
      .when(!disabled, (el) => el.on_click((_e, cx) => onPress(cx)))
      .when(Boolean(icon), (el) => el.child(svg(icon).size(12).flex_none()))
      .child(text);
  }

  projectChips(form, t) {
    const locked = this.phase !== "form";
    return v_flex().gap(4)
      .child(h_flex().flex_wrap().gap(6).children(form.choices.map((project) => this.chip(`launch-project-${project.id || "repo"}`, project.name, t, {
        chosen: project === form.project, disabled: locked && project !== form.project, icon: LAUNCH_ICONS.folder, onPress: (cx) => this.choose(project.id, cx),
      }))))
      .children(this.problemLines(form, "project", t))
      .children((this.projectsEntry()?.errors ?? []).map((error) => div().text_size(11).text_color(t.dim).whitespace_normal().child(error)));
  }

  machineChips(form, t) {
    const keys = machinesOf(form.project);
    if (keys.length < 2 && !this.choice?.machineLocked) return null;
    const shown = this.choice?.machineLocked ? [form.machine] : keys;
    return this.formRow("Machine", h_flex().flex_wrap().gap(6).children(shown.map((key) => {
      const away = !this.sample && !machineReady(key);
      return this.chip(`launch-machine-${key || "here"}`, machineLabel(key), t, {
        chosen: key === form.machine, disabled: away && key !== form.machine, tooltip: away ? `${key} est hors ligne` : null,
        icon: `mods/workspace-chrome/${key ? "server" : "monitor"}.svg`,
        onPress: (cx) => this.chooseMachine(key, cx),
      });
    })), t);
  }

  worktreeChips(form, t) {
    const worktree = usesWorktree(form.project, this.worktreeChoice);
    const options = [
      { id: "new", label: "Nouveau worktree", icon: ICONS.gitBranch, tooltip: "Une branche et un dossier pour cette tâche" },
      { id: "in-place", label: "Sur place", icon: LAUNCH_ICONS.folder, tooltip: "Dans le dépôt, sur sa branche courante" },
    ];
    return this.formRow("Worktree", h_flex().child(segmented("launch-worktree", options, worktree ? "new" : "in-place", t,
      (id, cx) => { this.worktreeChoice = id === "new"; cx.notify(); })), t);
  }

  skillChips(t) {
    const option = (skill, text) => this.chip(`launch-skill-${skill.replace("/", "") || "none"}`, text, t, {
      chosen: this.skill === skill, icon: skill ? LAUNCH_ICONS.sparkles : null, onPress: (cx) => { this.skill = skill; cx.notify(); },
    });
    return this.formRow("Skill", h_flex().flex_wrap().gap(6)
      .child(option("", "Aucun"))
      .children(LAUNCH_SKILLS.map((skill) => option(skill, skill))), t);
  }

  // Claude's model and its effort, each "Défaut" (claude's own) or a level.
  modelChoices(t) {
    const locked = this.phase !== "form";
    const options = (list) => list.map((option) => ({ id: option.id, label: option.label, icon: option.id && list === LAUNCH_MODELS ? LAUNCH_ICONS.sparkles : null }));
    return [
      this.formRow("Modèle", h_flex().child(segmented("launch-model", options(LAUNCH_MODELS), this.model, t,
        (id, cx) => { this.model = id; cx.notify(); }, { disabled: locked })), t),
      this.formRow("Effort", h_flex().child(segmented("launch-effort", options(LAUNCH_EFFORTS), this.effort, t,
        (id, cx) => { this.effort = id; cx.notify(); }, { disabled: locked })), t),
    ];
  }

  briefField(t) {
    return v_flex().gap(6)
      .child(div().text_size(12).font_semibold().text_color(t.foreground).child("Que doit faire Claude ?"))
      .child(div().px(12).py(10).rounded(10).bg(t.surface).border_1().border_color(this.fieldFocused ? t.accent : t.input)
        .when(this.fieldFocused, (el) => el.shadow_xs())
        .child(Textarea.new(this.field).w_full().text_size(13).text_color(t.foreground)))
      .child(div().text_size(11).text_color(t.dim).child("La première ligne devient le titre."));
  }

  problemLines(form, row, t) {
    return form.lines.filter((line) => line.row === row).map((line) => h_flex().gap(6).items_start().text_size(11).whitespace_normal()
      .text_color(line.tone === "ansi1" ? t.ansi1 : t.muted)
      .child(svg(LAUNCH_ICONS.alert).mt(1).size(11).flex_none())
      .child(div().flex_1().min_w(0).child(line.text)));
  }

  // A line of the summary card: an icon, what it is, and its value.
  infoRow(icon, label, value, t) {
    return h_flex().min_h(22).gap(8).items_center().text_size(11.5)
      .child(svg(icon).size(12).flex_none().text_color(t.dim))
      .child(div().w(52).flex_none().text_color(t.dim).child(label))
      .child(value);
  }

  link(id, text, t, onPress) {
    return div().id(id).flex_none().text_size(11.5).font_medium().text_color(t.accent).cursor_pointer().hover((s) => s.underline())
      .on_click((_e, cx) => onPress(cx)).child(text);
  }

  editBranch(branch, cx) {
    this.branchEdit = branch ?? "";
    this.branchInput.set_value(this.branchEdit);
    this.branchInput.focus();
    cx.notify();
  }

  branchRow(form, t) {
    const { preview } = form;
    if (preview.inPlace) return null;
    const editable = this.phase === "form";
    if (this.branchEdit === null || !editable) {
      return this.infoRow(ICONS.gitBranch, "Branche", h_flex().flex_1().min_w(0).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().font_family(MONO).text_size(11).text_color(t.foreground).child(preview.branch ?? "…"))
        .when(editable, (el) => el.child(this.link("launch-branch-edit", "Modifier", t, (cx) => this.editBranch(preview.branch, cx)))), t);
    }
    return v_flex().gap(4)
      .child(this.infoRow(ICONS.gitBranch, "Branche", h_flex().flex_1().min_w(0).h(28).px(8).items_center().rounded(6).bg(t.background).border_1()
        .border_color(this.branchFocused ? t.accent : t.input)
        .child(Input.new(this.branchInput).w_full().h_full().font_family(MONO).text_size(11.5).text_color(t.foreground)), t))
      .child(h_flex().pl(SUMMARY_INSET).gap(8).items_center()
        .child(div().text_size(11).text_color(t.dim).child("Nom libre : il ne suit plus le titre."))
        .child(this.link("launch-branch-reset", "Rétablir", t, (cx) => { this.branchEdit = null; cx.notify(); })));
  }

  // What the launch will make, derived from the field: title, branch and folder, with their problems.
  summaryCard(form, t) {
    const { preview } = form;
    return v_flex().id("launch-summary").w_full().px(12).py(10).gap(3).rounded(10).bg(withAlpha(t.surface, 0.6)).border_1().border_color(t.border)
      .when(this.phase !== "form" && Boolean(this.skill), (el) => el.child(this.infoRow(LAUNCH_ICONS.sparkles, "Skill", div().flex_1().min_w(0).truncate().text_color(t.foreground).child(this.skill), t)))
      .when(this.phase !== "form" && Boolean(this.model || this.effort), (el) => el.child(this.infoRow(LAUNCH_ICONS.sparkles, "Modèle",
        div().flex_1().min_w(0).truncate().text_color(t.foreground)
          .child([LAUNCH_MODELS.find((m) => m.id === this.model)?.label ?? "Défaut", this.effort ? `effort ${this.effort}` : ""].filter(Boolean).join(" · ")), t)))
      .child(this.infoRow(LAUNCH_ICONS.title, "Titre", div().flex_1().min_w(0).truncate().font_medium().text_color(preview.title ? t.foreground : t.dim).child(preview.title || "…"), t))
      .children([this.branchRow(form, t)].filter(Boolean))
      .children(this.problemLines(form, "branch", t).map((line) => line.pl(SUMMARY_INSET)))
      .child(this.infoRow(LAUNCH_ICONS.folder, "Dossier", div().flex_1().min_w(0).text_ellipsis_middle().overflow_hidden().whitespace_nowrap().font_family(MONO).text_size(11).text_color(t.muted).child(preview.folder ?? "…"), t))
      .child(div().pl(SUMMARY_INSET).text_size(11).text_color(t.dim).child(preview.from))
      .children(this.problemLines(form, "folder", t).map((line) => line.pl(SUMMARY_INSET)));
  }

  footer(form, t) {
    const shortcut = window()?.platform === "macos" ? "⌘↵" : "Ctrl+↵";
    return v_flex().gap(8)
      .when(Boolean(this.addError), (el) => el.child(notice("launch-add-error", this.addError, t.ansi1, { icon: LAUNCH_ICONS.alert })))
      .child(h_flex().pt(12).gap(8).items_center().border_t_1().border_color(t.border)
        .child(h_flex().flex_1().min_w(0).gap(6).items_center().text_size(11).text_color(t.dim)
          .child(svg(LAUNCH_ICONS.keyboard).size(12).flex_none())
          .child(div().truncate().child(`${shortcut} pour lancer`)))
        .when(!this.task, (el) => el.child(button("launch-add", "Ajouter à faire", "plain", t, (cx) => this.addTodo(cx), { disabled: !form.preview.title })))
        .child(button("launch-go", "Lancer", "primary", t, (cx) => this.launch(cx), { disabled: !form.canLaunch, shortcut })));
  }

  // The form scrolls (P10) when it outgrows the dialog, so it never runs under the footer.
  formBody(form, t) {
    return scrollBody("launch-form", v_flex().child(v_flex().flex_none().gap(14).pr(4)
      .child(this.briefField(t))
      .child(v_flex().gap(10)
        .child(this.formRow("Projet", this.projectChips(form, t), t))
        .children([this.machineChips(form, t)].filter(Boolean))
        .child(this.worktreeChips(form, t))
        .children(this.modelChoices(t))
        .child(this.skillChips(t)))
      .child(this.summaryCard(form, t))));
  }

  stepLine(line, t) {
    const mark = line.state === "done" ? svg(ICONS.check).size(11).text_color(t.ansi2)
      : line.state === "failed" ? svg(ICONS.close).size(11).text_color(t.ansi1)
      : svg(ICONS.spinner).size(12).text_color(t.working).spin(900);
    const tint = line.state === "done" ? t.ansi2 : line.state === "failed" ? t.ansi1 : t.working;
    return v_flex().gap(3)
      .child(h_flex().h(26).gap(10).items_center().text_size(12.5)
        .child(h_flex().size(20).flex_none().items_center().justify_center().rounded_full().bg(withAlpha(tint, 0.14)).child(mark))
        .child(div().flex_1().min_w(0).truncate().text_color(line.state === "failed" ? t.ansi1 : line.state === "done" ? t.muted : t.foreground)
          .when(line.state !== "done", (el) => el.font_medium()).child(line.text)))
      .when(Boolean(line.error) && line.error !== line.text, (el) => el.child(div().pl(30).child(notice(`launch-step-error-${line.text}`, line.error, t.ansi1))));
  }

  // While it launches: what was asked, as plain text, then the worker's checklist.
  launchingBody(form, entry, t) {
    const checklist = launchChecklist(entry ?? { taskId: this.task?.id ?? null, state: "running", steps: [] });
    return scrollBody("launch-progress", v_flex().child(v_flex().flex_none().gap(16)
      .child(v_flex().gap(4)
        .child(div().text_size(13).font_semibold().child(checklist.heading))
        .children(checklist.lines.map((line) => this.stepLine(line, t))))
      .child(this.summaryCard(form, t))));
  }

  launchingFooter(entry, t) {
    if (entry?.state !== "failed") return null;
    const { canRetry } = launchChecklist(entry);
    return h_flex().pt(12).justify_end().gap(8).border_t_1().border_color(t.border)
      .child(button("launch-close", "Fermer", "plain", t, () => this.closeDialog()))
      .when(canRetry, (el) => el.child(button("launch-retry", "Réessayer", "primary", t, (cx) => this.retry(entry, cx), { icon: LAUNCH_ICONS.refresh })));
  }

  // No project declared and no issue to work on: where to declare them.
  noProjectBody(t) {
    const entry = this.projectsEntry();
    const path = `${appHome()}/${PROJECTS_FILE}`;
    const unreadable = entry?.state === "invalid";
    return v_flex().flex_1().min_h(0).gap(12)
      .child(v_flex().flex_1().min_h(0).items_center().justify_center().gap(10)
        .child(h_flex().size(44).items_center().justify_center().rounded_full().bg(unreadable ? withAlpha(t.ansi1, 0.12) : t.hover)
          .text_color(unreadable ? t.ansi1 : t.dim).child(svg(unreadable ? LAUNCH_ICONS.alert : LAUNCH_ICONS.folder).size(19)))
        .child(div().text_size(14).font_semibold().text_center().whitespace_normal().text_color(unreadable ? t.ansi1 : t.foreground)
          .child(unreadable ? `projects.json illisible : ${entry.error}` : "Aucun projet déclaré."))
        .child(div().max_w(380).text_size(12).text_color(t.muted).text_center().whitespace_normal()
          .child("Déclare tes projets dans Réglages › Projets : dépôt par machine, sous-dossier, préfixe de branche, base.")))
      .child(h_flex().pt(12).justify_end().gap(8).border_t_1().border_color(t.border)
        .child(button("launch-copy-path", "Copier le chemin", "ghost", t, (cx) => cx.write_to_clipboard(path), { icon: ICONS.copy }))
        .child(div().flex_1())
        .child(button("launch-none-close", "Fermer", "plain", t, () => this.closeDialog()))
        .child(button("launch-open-settings", "Ouvrir les Réglages", "primary", t, () => this.openProjectSettings())));
  }

  // Réglages › Projets: benni-settings opens on the section named in shared("benni.settings.section").
  openProjectSettings() {
    if (checking()) return;
    setShared(SETTINGS_SECTION_KEY, "projects");
    this.closeDialog();
    openOverlay({ mod: "benni-settings", kind: "dialog", width: 680, height: 460 });
  }

  frame(id, body, t, form = null) {
    const where = form?.project ? `${form.project.name} · ${machineLabel(form.machine)}` : "Claude Code, dans une tâche du Cockpit";
    return v_flex().id(id).size_full().min_h(0).px(20).pt(18).pb(16).gap(16).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().gap(11)
        .child(h_flex().size(32).flex_none().items_center().justify_center().rounded(9).bg(withAlpha(CLAUDE_ORANGE, 0.14))
          .child(svg(LAUNCH_ICONS.claude).size(16).text_color(CLAUDE_ORANGE)))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(15).font_semibold().child("Nouvel agent"))
          .child(div().truncate().text_size(11.5).text_color(t.dim).child(where)))
        .child(iconButton(`${id}-close`, ICONS.close, "Fermer", t, () => this.closeDialog())))
      .children(body);
  }

  view(cx, t) {
    const form = this.form(cx);
    if (!form.project) return this.frame("cockpit-launch", [this.noProjectBody(t)], t);
    if (this.phase === "launching") {
      const entry = this.progress();
      return this.frame("cockpit-launch", [this.launchingBody(form, entry, t), this.launchingFooter(entry, t)].filter(Boolean), t, form);
    }
    return this.frame("cockpit-launch", [this.formBody(form, t), this.footer(form, t)], t, form);
  }

  // Under `herdr-app check`: the form (branch typed by hand, a validation line, in place with a
  // skill), a launch under way, a failed one, and the dialog without any project.
  checkViews(cx, t) {
    const views = [];
    this.branchEdit = null;
    views.push(this.view(cx, t));
    this.branchEdit = "feat/a..b";
    views.push(this.view(cx, t));
    this.branchEdit = null;
    this.worktreeChoice = false;
    this.skill = LAUNCH_SKILLS[0];
    views.push(this.view(cx, t));
    this.worktreeChoice = null;
    const form = this.form(cx);
    this.phase = "launching";
    for (const entry of this.sample.entries) views.push(this.frame("cockpit-launch-check", [this.launchingBody(form, entry, t), this.launchingFooter(entry, t)].filter(Boolean), t));
    this.phase = "form";
    this.skill = "";
    views.push(this.frame("cockpit-launch-none", [this.noProjectBody(t)], t));
    return v_flex().children(views.map((view) => div().h(LAUNCH_DIALOG.height).flex_none().child(view)));
  }

  render(cx) {
    const t = theme();
    const body = this.sample ? this.checkViews(cx, t) : this.view(cx, t);
    return div().size_full().track_focus(this.handle).on_key_down((event, cx) => this.onKey(event, cx)).child(body);
  }
}

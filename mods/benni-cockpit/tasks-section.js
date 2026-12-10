// The Cockpit's Tâches section (design §9): the one-line add, the five groups and their folds,
// task rows with their hover actions (↑ ↓ and the « … » menu), the unreadable, loading and empty
// states. It draws every machine's tasks from shared("benni.machines.tasks") and writes through
// tasks-store.js; its fold, add status and open briefs live in the panel copy's localStorage.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { appHome, checking, shared, setShared, run } from "herdr";
import { machineOfKey } from "./machine-files.js";
import { readTitle } from "./contract.js";
import { createTask, moveInGroup, transition, canApply } from "./tasks.js";
import { changeTasks, changeTask, tasksCache } from "./tasks-store.js";
import {
  taskGroups, DEFAULT_FOLDED, addedStatus, addHint, addPlaceholder, rightSlot, secondLine, menuActions, datesText,
  unreadableNotice, openTaskCount, topOfGroup, writeFailureText, closesThroughClean,
} from "./tasks-view.js";
import { markOf, BREAKPOINTS } from "./agent-rows.js";
import { statusButtons, cleanCard, codeTint, orphansText, resumeAllLabel, LOCAL_BRANCH_TOOLTIP } from "./task-actions.js";
import { addRequest } from "./task-operations.js";
import { randomUuid } from "./launch-plan.js";
import { REQUESTS_KEY } from "./launcher.js";
import { openLaunchDialog } from "./launch-open.js";
import {
  ICONS, sectionTitle, countPill, iconButton, stepButton, textButton, statusMark, statusColumn, notice, confirmCard, scrollBody, chip,
  popupSurface, popupRow, skeletonBar,
} from "./ui.js";

const SKELETON_AFTER_MS = 300;
const HIGHLIGHT_MS = 1500;
const MENU_REOPEN_GUARD_MS = 300;
const STATUS_BUTTON_GAP = 4;
// A row's 10 px side padding, its highlight ring (a border, kept transparent) included, so titles line up with the agents'.
const ROW_PADDING_X = 10;
const RING_WIDTH = 1;
const TASK_INDENT = 24; // line 2 starts under the title: the 18 px id plus the 6 px gap
const BRIEF_BOX = 85;
const STATUS_OF_ACTION = { toIdea: "idea", toTodo: "todo", close: "closed" };
const PAUSE_CONFIRM_MS = 4000;
// The restart notice shows when Herdr starts with running tasks left without agent: within this time.
const RESTART_NOTICE_WINDOW_MS = 180000;
const REQUEST_COMMANDS = { pause: "pause", resume: "resume", "resume-all": "resume-all", "clean-check": "clean-check", clean: "clean" };
const TINTS = (t) => ({ accent: t.accent, muted: t.muted, ansi5: t.ansi5, ansi1: t.ansi1 });

function storedFolds() {
  try {
    const value = JSON.parse(localStorage.getItem("tasks.folded") ?? "null");
    return Array.isArray(value) ? new Set(value) : new Set(DEFAULT_FOLDED);
  } catch {
    return new Set(DEFAULT_FOLDED);
  }
}

const nowIso = () => new Date().toISOString();
const tasksPathOn = (machine) => (machine ? "~/.config/herdr-app/benni/tasks.json" : `${appHome()}/benni/tasks.json`);

export class TasksSection {
  init(cx) {
    this.startedAt = Date.now();
    this.folded = storedFolds();
    this.allClosed = false;
    this.addStatus = localStorage.getItem("add.status") === "idea" ? "idea" : "todo";
    this.addText = "";
    this.addFocused = false;
    this.addError = "";
    this.addInput = InputState.new({});
    this.addInput.on("change", (_e, cx) => {
      const text = this.addInput.value();
      if (Boolean(text) !== Boolean(this.addText)) cx.notify();
      this.addText = text;
    });
    this.addInput.on("focus", (_e, cx) => { this.addFocused = true; cx.notify(); });
    this.addInput.on("blur", (_e, cx) => { this.addFocused = false; cx.notify(); });
    this.hovered = null;
    this.open = new Set(); // keys of tasks whose brief is shown
    this.menu = null; // key of the task whose « … » menu is open
    this.menuClosedAt = { key: null, at: 0 };
    this.errors = new Map(); // key -> the line under that row
    this.highlighted = null;
    this.view = null; // the last render's inputs, for the add line's submit
    this.armedPause = null; // key of the task whose « Confirmer la pause » is armed
    this.cards = new Map(); // key -> { checkId, cleanId } of an open Nettoyer card
    this.restartNotice = null; // null until decided, then "shown" or "gone"
    this.checkHovered = new Set(); // under `herdr-app check`: rows drawn as hovered
    this.addInput.on("submit", (event, cx) => this.addTask(Boolean(event?.shift), cx));
    if (!checking()) cx.timer.after(SKELETON_AFTER_MS, (cx) => cx.notify());
  }

  /** Gives `key`'s row the keyboard ring for a moment (a click on « Tâche 12 » in an agent's detail). */
  highlight(key, cx) {
    this.highlighted = key;
    this.open.delete(key);
    cx.notify();
    cx.timer.after(HIGHLIGHT_MS, (cx) => {
      if (this.highlighted === key) { this.highlighted = null; cx.notify(); }
    });
  }

  failed(key, error, cx) {
    this.errors.set(key, writeFailureText(error?.message ?? String(error)));
    cx.notify();
  }

  run(key, write, cx) {
    this.errors.delete(key);
    cx.spawn(async (cx) => {
      try {
        await write();
      } catch (error) {
        this.failed(key, error, cx);
      }
    });
  }

  addTask(shift, cx) {
    const view = this.view;
    const title = readTitle(this.addInput.value());
    if (!view || !title || view.targetAway) return;
    const machine = view.targetMachine;
    const key = machine ?? "";
    const status = addedStatus(this.addStatus, shift);
    this.addInput.set_value("");
    this.addText = "";
    this.addError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const now = nowIso();
      try {
        await changeTasks(machine, (file) => createTask(file, { title, status, machine: key, now, order: topOfGroup(tasksCache(), key, file, status) }).file, now);
      } catch (error) {
        this.addError = writeFailureText(error?.message ?? String(error), "Tâche non créée");
        cx.notify();
      }
    });
  }

  move(row, direction, groupRows, cx) {
    const moved = moveInGroup(groupRows, row.key, direction);
    if (!moved) return;
    this.run(row.key, () => changeTask(machineOfKey(row.machine), row.task.id, (task) => ({ ...task, order: moved.order }), nowIso()), cx);
  }

  /** Leaves a request for the worker (shared "benni.cockpit.requests") and wakes it; returns its id. */
  sendRequest(kind, fields) {
    const request = { id: randomUuid(), kind, ...fields };
    if (checking()) return request.id;
    setShared(REQUESTS_KEY, addRequest(shared(REQUESTS_KEY), request, Date.now()));
    run(`benni-cockpit.${REQUEST_COMMANDS[kind]}`);
    return request.id;
  }

  onTask(row, kind, fields = {}) {
    return this.sendRequest(kind, { machine: row.machine, taskId: row.task.id, ...fields });
  }

  pause(row, confirm, cx) {
    if (confirm && this.armedPause !== row.key) {
      this.armedPause = row.key;
      cx.notify();
      cx.timer.after(PAUSE_CONFIRM_MS, (cx) => {
        if (this.armedPause === row.key) { this.armedPause = null; cx.notify(); }
      });
      return;
    }
    this.armedPause = null;
    this.onTask(row, "pause");
    cx.notify();
  }

  pressStatus(row, button, cx) {
    this.errors.delete(row.key);
    if (button.action === "launch") return openLaunchDialog({ taskId: row.task.id, machine: row.machine });
    if (button.action === "pause") return this.pause(row, button.confirm, cx);
    if (button.action === "resume") { this.onTask(row, "resume"); return cx.notify(); }
    if (button.action === "clean") return this.checkClean(row, cx);
  }

  resumeAll(cx) {
    this.restartNotice = "gone";
    this.sendRequest("resume-all", {});
    cx.notify();
  }

  checkClean(row, cx) {
    this.cards.set(row.key, { checkId: this.onTask(row, "clean-check"), cleanId: null });
    cx.notify();
  }

  // { force }: « Supprimer quand même »; { deleteBranch }: « Nettoyer et supprimer la branche ».
  clean(row, { force = false, deleteBranch = false }, cx) {
    const card = this.cards.get(row.key);
    if (!card) return;
    const fields = { ...(force ? { force: true } : {}), ...(deleteBranch ? { deleteBranch: true } : {}) };
    this.cards.set(row.key, { ...card, cleanId: this.onTask(row, "clean", fields) });
    cx.notify();
  }

  closeCard(row, cx) {
    this.cards.delete(row.key);
    cx.notify();
  }

  // « Ouvrir le worktree pour commiter »: a space on the worktree, so Johan commits before cleaning.
  openWorktree(row, folder, cx) {
    this.cards.delete(row.key);
    run("space.new", { folder, machine: row.machine, focus: true });
    cx.notify();
  }

  applyMenu(row, action, cx) {
    this.menu = null;
    cx.notify();
    if (action === "copyWorktree") return cx.write_to_clipboard(row.task.folder);
    if (action === "copyTasksPath") return cx.write_to_clipboard(tasksPathOn(machineOfKey(row.machine)));
    if (action === "close" && closesThroughClean(row.task)) return this.checkClean(row, cx);
    this.changeStatus(row, action, cx);
  }

  // A move between groups, written to the task's tasks.json (no worktree checked: see applyMenu).
  changeStatus(row, action, cx) {
    const status = STATUS_OF_ACTION[action];
    this.run(row.key, () => {
      const now = nowIso();
      return changeTasks(machineOfKey(row.machine), (file) => {
        const topOrder = topOfGroup(tasksCache(), row.machine, file, status);
        return { ...file, tasks: file.tasks.map((task) => (task.id === row.task.id ? transition(task, action, now, { topOrder }) : task)) };
      }, now);
    }, cx);
  }

  toggleFold(id, cx) {
    if (this.folded.has(id)) this.folded.delete(id);
    else this.folded.add(id);
    localStorage.setItem("tasks.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  chooseAddStatus(status, cx) {
    this.addStatus = status;
    localStorage.setItem("add.status", status);
    cx.notify();
  }

  toggleMenu(key, cx) {
    const justClosed = this.menuClosedAt.key === key && Date.now() - this.menuClosedAt.at < MENU_REOPEN_GUARD_MS;
    this.menu = this.menu === key || justClosed ? null : key;
    cx.notify();
  }

  segment(status, label, t) {
    const chosen = this.addStatus === status;
    return h_flex().id(`tasks-add-${status}`).h(20).px(6).flex_none().items_center().rounded(5).text_size(11).font_medium()
      .text_color(chosen ? t.foreground : t.dim)
      .when(chosen, (el) => el.bg(t.selected))
      .when(!chosen, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
      .on_click((_e, cx) => { cx.stop_propagation(); this.chooseAddStatus(status, cx); })
      .child(label);
  }

  addLine(view, t) {
    const placeholder = addPlaceholder(view.targetMachine, view.targetAway);
    const field = div().relative().flex_1().min_w(0).h_full()
      .when(!this.addText, (el) => el.child(div().absolute().left(0).top(0).bottom(0).flex().items_center().text_size(12.5).text_color(t.dim).child(placeholder)))
      .when(!view.targetAway, (el) => el.child(Input.new(this.addInput).w_full().h_full().text_size(12.5).text_color(t.foreground)));
    return h_flex().id("tasks-add").mx(6).h(28).flex_none().px(10).gap(8).items_center().rounded(7).bg(t.background).border_1()
      .border_color(this.addFocused ? t.accent + "80" : t.border)
      .when(!this.addFocused && !view.targetAway, (el) => el.hover((s) => s.border_color(t.input)))
      .when(view.targetAway, (el) => el.opacity(0.5))
      .child(svg(ICONS.plus).size(12).flex_none().text_color(t.dim))
      .child(field)
      .child(h_flex().flex_none().gap(2).items_center().child(this.segment("todo", "À faire", t)).child(this.segment("idea", "Idée", t)));
  }

  groupTitle(group, view, t) {
    return h_flex().id(`tasks-group-${group.id}`).h(24).flex_none().px(10).gap(8).items_center().rounded(7)
      .cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .on_click((_e, cx) => this.toggleFold(group.id, cx))
      .child(statusColumn(svg(group.folded ? ICONS.chevronRight : ICONS.chevronDown).size(12).text_color(t.muted)))
      .child(div().flex_none().text_size(11).font_semibold().text_color(t.muted).child(group.label))
      .child(countPill(group.count, t))
      .when(group.id === "running", (el) => el.children([this.resumeAllButton(view, t)].filter(Boolean)));
  }

  // « Tout reprendre (n) »: only for running tasks without agent for 30 s; « Reprise 2/3… » meanwhile.
  resumeAllButton(view, t) {
    const running = view.resumeAll?.state === "running" ? view.resumeAll : null;
    if (view.resumable === 0 && !running) return null;
    return h_flex().flex_1().justify_end().child(stepButton("tasks-resume-all", resumeAllLabel(view.resumable, null), t.accent, (cx) => this.resumeAll(cx),
      { busy: running ? resumeAllLabel(view.resumable, running) : null }));
  }

  menuList(row, t) {
    const key = row.key;
    return popupSurface(`task-menu-${key}`, t).w(230)
      .on_mouse_down_out((_e, cx) => {
        this.menu = null;
        this.menuClosedAt = { key, at: Date.now() };
        cx.notify();
      })
      .children(menuActions(row.task).map(({ action, label }) => popupRow(`task-menu-${key}-${action}`, t, { onPress: (cx) => this.applyMenu(row, action, cx) })
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(label))));
  }

  menuButton(row, t) {
    const key = row.key;
    const trigger = iconButton(`task-menu-button-${key}`, ICONS.ellipsis, "Plus", t, (cx) => this.toggleMenu(key, cx));
    const list = this.menuList(row, t);
    return Popup.new(`task-menu-popup-${key}`, trigger).anchor("top_right").when(this.menu === key, (el) => el.content(list));
  }

  // The row's status buttons (design §9.3), or the busy one while an operation runs on it.
  statusControls(row, live, operation, t) {
    const tints = TINTS(t);
    if (operation?.busy) return [stepButton(`task-busy-${row.key}`, operation.busy, t.muted, () => {}, { busy: operation.busy })];
    const leftover = Boolean(this.view?.leftovers?.[row.key]);
    return statusButtons(row.task, { live: Boolean(live), agentWorking: live?.agent?.status === "working", leftover }).map((button) => {
      const armed = button.action === "pause" && this.armedPause === row.key;
      return stepButton(`task-${button.action}-${row.key}`, armed ? "Confirmer la pause" : button.label, armed ? t.ansi1 : tints[button.tint],
        (cx) => this.pressStatus(row, button, cx), { tooltip: button.tooltip });
    });
  }

  rowActions(row, position, groupRows, live, operation, t) {
    const statusControls = this.statusControls(row, live, operation, t);
    const actions = [];
    if (statusControls.length > 0) actions.push(h_flex().flex_none().gap(STATUS_BUTTON_GAP).items_center().children(statusControls), div().w(2).flex_none());
    if (row.status !== "closed") {
      actions.push(iconButton(`task-up-${row.key}`, ICONS.chevronUp, "Monter", t, (cx) => this.move(row, "up", groupRows, cx), { disabled: position.first }));
      actions.push(iconButton(`task-down-${row.key}`, ICONS.chevronDown, "Descendre", t, (cx) => this.move(row, "down", groupRows, cx), { disabled: position.last }));
    }
    actions.push(this.menuButton(row, t));
    return h_flex().flex_none().gap(0).items_center().children(actions);
  }

  restingEnd(row, live, view, t) {
    const slot = rightSlot(row.task, live ? markOf(live.agent, live.entry) : null, { leftover: Boolean(view.leftovers?.[row.key]) });
    if (!slot) return null;
    if (slot.kind === "mark") return statusColumn(statusMark(slot.mark, t));
    if (slot.kind === "project" && view.width < BREAKPOINTS.elapsed) return null;
    return div().flex_none().text_size(11).text_color(t.dim).child(slot.text);
  }

  machineTag(row, view, t) {
    if (!row.machine) return null;
    const away = view.offline.includes(row.machine);
    return chip(away ? `${row.machine} · hors ligne` : row.machine, t);
  }

  taskRow(row, position, groupRows, view, t) {
    const { key, task } = row;
    const away = Boolean(row.machine) && view.offline.includes(row.machine);
    const invalid = view.cache[row.machine]?.state === "invalid";
    const inert = away || invalid;
    const live = view.liveOf.get(key) ?? null;
    const operation = view.operations?.[key] ?? null;
    const showActions = !inert && (this.hovered === key || this.menu === key || this.armedPause === key || this.checkHovered.has(key));
    const busyAtRest = !inert && !showActions && Boolean(operation?.busy);
    const quiet = row.status === "idea" || row.status === "closed";
    const line = secondLine(task, view.now);
    const tag = this.machineTag(row, view, t);
    const lineOne = h_flex().h(28).gap(6).items_center()
      .child(div().w(18).flex_none().flex().justify_end().text_size(10.5).text_color(t.dim).child(String(task.id)))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(quiet ? t.muted : t.foreground).child(task.title || "Sans titre"))
      .when(!showActions && !line && Boolean(tag), (el) => el.child(tag))
      .children([showActions ? this.rowActions(row, position, groupRows, live, operation, t)
        : busyAtRest ? h_flex().flex_none().children(this.statusControls(row, live, operation, t))
        : this.restingEnd(row, live, view, t)].filter(Boolean));
    const lineTwo = line && h_flex().h(18).pl(TASK_INDENT).gap(5).items_center().text_size(11).text_color(t.dim)
      .when(Boolean(line.project), (el) => el.child(div().flex_none().child(line.project)))
      .when(Boolean(line.project && line.branch), (el) => el.child(div().flex_none().child("·")))
      .when(Boolean(line.branch), (el) => el.child(svg(ICONS.gitBranch).size(11).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(line.branch)))
      .when(Boolean(line.proposed && line.project && !line.branch), (el) => el.child(div().flex_none().child("·")))
      .when(line.proposed, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child("proposée par un agent")))
      .when(!line.branch, (el) => el.child(div().flex_1()))
      .children([tag].filter(Boolean));
    const opened = this.open.has(key) && !live;
    const brief = opened && v_flex().pl(TASK_INDENT).pb(6).gap(4)
      .when(Boolean(task.brief), (el) => el.child(div().id(`task-brief-${key}`).max_h(BRIEF_BOX).overflow_y_scroll().text_size(11.5).line_height("17px")
        .text_color(t.muted).whitespace_normal().child(task.brief)))
      .child(div().text_size(10.5).text_color(t.dim).child(datesText(task, view.now)));
    const error = this.errors.get(key);
    const failure = !inert && operation?.error ? operation : null;
    const card = !inert && this.cards.has(key) ? this.cleanCardView(row, view, t) : null;
    const body = v_flex().id(`task-${row.machine}-${task.id}`).flex_none().px(ROW_PADDING_X - RING_WIDTH).rounded(7).border_1()
      .border_color(this.highlighted === key ? t.accent + "80" : t.background + "00")
      .child(lineOne)
      .when(Boolean(lineTwo), (el) => el.child(lineTwo))
      .when(Boolean(brief), (el) => el.child(brief))
      .when(Boolean(error), (el) => el.child(div().pl(TASK_INDENT).pb(4).text_size(11).text_color(t.ansi1).whitespace_normal().child(error)))
      .when(Boolean(failure), (el) => el.child(this.failureLine(row, failure, t)))
      .when(Boolean(card), (el) => el.child(card));
    if (inert) return body.opacity(away ? 0.5 : 0.6).when(away, (el) => el.tooltip(`${row.machine} est hors ligne`));
    return body.cursor_pointer()
      .hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .on_hover((hovered, cx) => {
        if (hovered) this.hovered = key;
        else if (this.hovered === key) this.hovered = null;
        cx.notify();
      })
      .on_click((_e, cx) => {
        if (live) return view.focusPane(live.agent.pane);
        if (this.open.has(key)) this.open.delete(key);
        else this.open.add(key);
        cx.notify();
      });
  }

  // The last operation's failure under the row; a vanished worktree offers to make it again.
  failureLine(row, operation, t) {
    return v_flex().pl(TASK_INDENT).pb(6).gap(4)
      .child(div().text_size(11).text_color(t.ansi1).whitespace_normal().child(operation.error))
      .when(Boolean(operation.worktreeGone), (el) => el.child(h_flex().child(stepButton(`task-recreate-${row.key}`, "Recréer depuis la branche", t.accent,
        (cx) => { this.onTask(row, "resume", { recreate: true }); cx.notify(); }))));
  }

  cleanCardView(row, view, t) {
    const ids = this.cards.get(row.key);
    const launches = view.launches ?? {};
    const pendingClean = ids.cleanId ? { state: "running", steps: [] } : null;
    const card = view.cardStates?.[row.key] ?? cleanCard({ check: launches[ids.checkId] ?? null, clean: ids.cleanId ? launches[ids.cleanId] ?? pendingClean : null });
    if (card.phase === "done") {
      this.cards.delete(row.key);
      return null;
    }
    const inner = (id) => v_flex().id(id).rounded(8).bg(t.surface).border_1().border_color(t.border).p(10).gap(8);
    const buttons = (...children) => h_flex().flex_wrap().justify_end().gap(6).items_center().children(children.filter(Boolean));
    const cancel = stepButton(`task-clean-cancel-${row.key}`, "Annuler", t.muted, (cx) => this.closeCard(row, cx));
    const id = `task-clean-${row.key}`;
    let content;
    if (card.phase === "checking" || card.phase === "running") {
      content = inner(id).child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.muted)
        .child(svg(ICONS.spinner).size(12).flex_none().text_color(t.muted).spin(900))
        .child(div().flex_1().min_w(0).truncate().child(card.text)));
    } else if (card.phase === "clean") {
      content = inner(id)
        .child(v_flex().gap(4)
          .child(div().text_size(12).font_medium().text_color(t.foreground).child("Supprimer le worktree ?"))
          .child(div().text_size(11).text_color(t.dim).overflow_hidden().whitespace_nowrap().text_ellipsis_middle().child(card.worktree))
          .child(div().text_size(11.5).text_color(t.muted).whitespace_normal().child(card.keeps))
          .when(Boolean(card.ignored), (el) => el.child(div().text_size(11).text_color(t.dim).whitespace_normal().child(card.ignored)))
          .when(Boolean(card.deleteBranch?.warning), (el) => el.child(div().text_size(11.5).text_color(t.ansi1).whitespace_normal().child(card.deleteBranch.warning))))
        .child(buttons(cancel, this.deleteBranchButton(row, card.deleteBranch, t),
          stepButton(`task-clean-go-${row.key}`, "Nettoyer", t.ansi5, (cx) => this.clean(row, {}, cx))));
    } else if (card.phase === "dirty") {
      content = confirmCard(id, t)
        .child(div().text_size(12).font_medium().text_color(t.ansi1).child(card.title))
        .child(v_flex().gap(2).children(card.files.map((file, index) => h_flex().h(18).gap(4).items_center().text_size(11)
          .child(div().w(18).flex_none().text_color(t[codeTint(file.code)] ?? t.muted).child(file.code))
          .child(div().id(`task-clean-file-${row.key}-${index}`).flex_1().min_w(0).truncate().text_color(t.muted).child(file.path))))
          .when(Boolean(card.more), (el) => el.child(div().pl(22).text_size(11).text_color(t.dim).child(card.more))))
        .child(div().text_size(11.5).text_color(t.muted).child("Ils seront perdus. La branche reste."))
        .when(Boolean(card.ignored), (el) => el.child(div().text_size(11).text_color(t.dim).whitespace_normal().child(card.ignored)))
        .child(div().id(`task-clean-open-${row.key}`).text_size(11.5).text_color(t.accent).cursor_pointer().hover((s) => s.underline())
          .on_click((_e, cx) => { cx.stop_propagation(); this.openWorktree(row, card.worktree, cx); })
          .child("Ouvrir le worktree pour commiter"))
        .child(buttons(cancel, textButton(`task-clean-force-${row.key}`, "Supprimer quand même", "danger", t, (cx) => this.clean(row, { force: true }, cx))));
    } else if (card.phase === "in-place" || card.phase === "gone") {
      const why = card.phase === "gone" ? "Rien à supprimer : le worktree n'existe plus." : "Rien à supprimer : ce projet travaille sur place.";
      content = inner(id)
        .child(div().text_size(11.5).text_color(t.muted).whitespace_normal().child(why))
        .child(buttons(cancel, this.markDoneButton(row, t)));
    } else {
      content = inner(id)
        .child(div().text_size(11.5).text_color(t.ansi1).whitespace_normal().child(card.error))
        .child(buttons(cancel, stepButton(`task-clean-retry-${row.key}`, "Réessayer", t.muted, (cx) => this.checkClean(row, cx))));
    }
    // The card takes its clicks: they never reach the row (which would open the brief or focus the agent).
    return div().id(`task-clean-frame-${row.key}`).pl(TASK_INDENT).pb(8).on_click((_e, cx) => cx.stop_propagation()).child(content);
  }

  // The Nettoyer card's « Marquer fait », for a task that is not done yet (null for a done one).
  markDoneButton(row, t) {
    if (!canApply(row.task, "close")) return null;
    return stepButton(`task-clean-close-${row.key}`, "Marquer fait", t.muted, (cx) => { this.closeCard(row, cx); this.changeStatus(row, "close", cx); });
  }

  // « Nettoyer et supprimer la branche », red when the branch holds commits found nowhere else (null: no branch to delete).
  deleteBranchButton(row, option, t) {
    if (!option) return null;
    return stepButton(`task-clean-branch-${row.key}`, "Nettoyer et supprimer la branche", option.risky ? t.ansi1 : t.ansi5,
      (cx) => this.clean(row, { deleteBranch: true }, cx), { tooltip: LOCAL_BRANCH_TOOLTIP });
  }

  restartNoticeView(view, t) {
    return div().pb(4).child(notice("tasks-restart", t.accent)
      .child(h_flex().gap(8).items_start()
        .child(div().flex_1().min_w(0).whitespace_normal().child(orphansText(view.resumable)))
        .child(iconButton("tasks-restart-dismiss", ICONS.close, "Masquer", t, (cx) => { this.restartNotice = "gone"; cx.notify(); })))
      .child(h_flex().child(stepButton("tasks-restart-resume", "Tout reprendre", t.accent, (cx) => this.resumeAll(cx)))));
  }

  // Shown once, when Herdr starts with running tasks left without agent, until used, dismissed or moot.
  updateRestartNotice(view) {
    if (this.restartNotice === null && view.resumable > 0) this.restartNotice = view.now - this.startedAt < RESTART_NOTICE_WINDOW_MS ? "shown" : "gone";
    if (this.restartNotice === "shown" && view.resumable === 0) this.restartNotice = "gone";
    return this.restartNotice === "shown";
  }

  groupBlock(group, view, t) {
    const block = [this.groupTitle(group, view, t)];
    if (group.folded) return block;
    if (group.rows.length === 0) {
      block.push(div().h(24).flex_none().pl(ROW_PADDING_X + TASK_INDENT).flex().items_center().text_size(11).text_color(t.dim).child("Rien à faire."));
    }
    group.rows.forEach((row, index) => {
      block.push(this.taskRow(row, { first: index === 0, last: index === group.rows.length - 1 }, group.rows, view, t));
    });
    if (group.olderCount > 0) {
      block.push(h_flex().id("tasks-older").h(24).flex_none().pl(10 + TASK_INDENT).items_center().rounded(7).text_size(11).text_color(t.muted)
        .cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
        .on_click((_e, cx) => { this.allClosed = true; cx.notify(); })
        .child(`Voir les ${group.olderCount} plus anciennes`));
    }
    return block;
  }

  invalidNotice(machine, error, t) {
    return notice(`tasks-invalid-${machine}`, t.ansi1)
      .child(div().whitespace_normal().child(unreadableNotice(machineOfKey(machine), error)))
      .child(h_flex().child(stepButton(`tasks-invalid-copy-${machine}`, "Copier le chemin", t.ansi1, (cx) => cx.write_to_clipboard(tasksPathOn(machineOfKey(machine))))));
  }

  listContent(view, t) {
    const items = [];
    if (this.updateRestartNotice(view)) items.push(this.restartNoticeView(view, t));
    for (const [machine, entry] of Object.entries(view.cache)) {
      if (entry?.state === "invalid") items.push(this.invalidNotice(machine, entry.error, t));
    }
    const loading = !view.cache[""] || view.cache[""].state === "unknown";
    if (view.rows.length === 0 && loading) {
      if (view.now - this.startedAt >= SKELETON_AFTER_MS || view.forceSkeleton) {
        items.push(v_flex().px(16).py(8).gap(10).children(["60%", "45%", "70%"].map((width) => skeletonBar(width, t))));
      }
    } else if (view.rows.length === 0) {
      items.push(div().p(8).text_size(11.5).text_color(t.dim).whitespace_normal()
        .child("Aucune tâche. Note une idée ci-dessus, ou lance un agent avec « + Claude »."));
    } else {
      for (const group of taskGroups(view.rows, { folded: this.folded, allClosed: this.allClosed })) items.push(...this.groupBlock(group, view, t));
    }
    return v_flex().p(6).gap(2).children(items);
  }

  // Under `herdr-app check`: the sample's list, then the states it cannot show at once (an away
  // machine's add line, loading, no task at all).
  checkContent(view, t) {
    const sampleRow = view.rows.find((row) => row.key === this.menu);
    return v_flex()
      .child(this.listContent(view, t))
      .when(Boolean(sampleRow), (el) => el.child(this.menuList(sampleRow, t)))
      .child(this.addLine({ ...view, targetMachine: "wsl", targetAway: true }, t))
      .child(this.listContent({ ...view, cache: {}, rows: [], forceSkeleton: true }, t))
      .child(this.listContent({ ...view, cache: { "": { state: "ready", tasks: [], error: "" } }, rows: [] }, t));
  }

  /**
   * The section: title, add line (with its hint while focused and its last error), then the list.
   * view: { now, width, cache, rows, liveOf (task key -> { agent, entry }), offline (machine names),
   * targetMachine, targetAway, focusPane(pane), forceSkeleton?, checkStates? }.
   */
  render(view, t) {
    this.view = view;
    return v_flex().id("cockpit-tasks-section").flex_1().min_h(0)
      .child(sectionTitle("Tâches", t, { count: openTaskCount(view.rows) }))
      .child(this.addLine(view, t))
      .when(this.addFocused, (el) => el.child(div().h(18).flex_none().px(16).flex().items_center().text_size(10.5).text_color(t.dim).child(addHint(this.addStatus))))
      .when(Boolean(this.addError), (el) => el.child(div().px(16).pt(4).text_size(11).text_color(t.ansi1).whitespace_normal().child(this.addError)))
      .child(div().h(4).flex_none())
      .child(scrollBody("cockpit-tasks", view.checkStates ? this.checkContent(view, t) : this.listContent(view, t)));
  }
}

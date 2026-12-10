import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, Popup } from "gpui-base";
import { agents, spaces, terminals, machines, panes, focused, layout, shared, theme, run, openOverlay, window, settings, checking } from "herdr";
import { orderAgents, listView } from "./agent-order.js";
import {
  markOf, rowTitle, rowDetail, progressOf, elapsedText, agoText, headerSummary, needsHookNotice, usesDenseRows, isClaudeAgent,
  BREAKPOINTS, ROW_HEIGHT,
} from "./agent-rows.js";
import { machineOfAgent, bareTerminal } from "./cockpit-model.js";
import { createTask, transition } from "./tasks.js";
import { changeTasks, changeTask, tasksCache, TASKS_CACHE_KEY } from "./tasks-store.js";
import { taskRows, topOfGroup, statusWord, writeFailureText } from "./tasks-view.js";
import { linkAgents, linkInputs, tasksByMachine, splitTaskKey, linkCandidates, taskKey } from "./task-links.js";
import { TasksSection } from "./tasks-section.js";
import { findNode } from "./open-state.js";
import { spaceMark } from "./space-mark.js";
import { checkSample } from "./check-sample.js";
import { AGENTS_KEY, HOOK_KEY, DISKS_KEY, HOOK_DIALOG } from "./worker.js";
import { diskRows } from "./disk.js";
import { disksSection } from "./disks-section.js";
import { RECORDING_KEY } from "./recorder.js";
import { micButton } from "./recording-view.js";
import { RecordingStrips } from "./recording-strips.js";
import { openRecordPicker } from "./recording-open.js";
import { recordingSample } from "./recording-sample.js";
import { LAUNCHES_KEY, REQUESTS_KEY, machineIsReady } from "./launcher.js";
import { tasksToResume, sessionTerminal } from "./task-operations.js";
import { taskOperations, withoutAgentSince, resumableNow, RESUMABLE_AFTER_MS } from "./task-actions.js";
import { openLaunchDialog } from "./launch-open.js";
import { machineOfKey } from "./machine-files.js";
import { DELEGATIONS_KEY } from "./delegator.js";
import { delegationsView } from "./delegations-view.js";
import { DelegationsSection } from "./delegations-section.js";
import { delegationsSample } from "./delegations-sample.js";
import {
  ICONS, sectionTitle, countPill, iconButton, stepButton, statusMark, statusColumn, ALERT_FILL, alertBar, notice, confirmCard,
  scrollBody, bar, chip, textButton, popupSurface, popupRow,
} from "./ui.js";

const COCKPIT_NODE = "cockpit";
const ELAPSED_REFRESH_MS = 30000;
const FOLD_LINE_HEIGHT = 24;
const NOTICE_LINE_HEIGHT = 24;
const ROW_INDENT = 24; // line 2 starts under the title: the 16 px status column plus the 8 px gap
const DETAIL_INDENT = 34;
const QUESTION_BOX = 85; // 5 lines of 17 px
const CHECKLIST_BOX = 220;
const HEADER_HEIGHT = 42;
const AGENTS_SHARE = 0.45; // of the card's body, the rest going to Tâches (design §4.3)
const EXPANDED_ESTIMATE = 160; // an expanded row's detail, until the list is measured
const CREATED_SHOWN_MS = 1200;
const LINK_ROWS_SHOWN = 8;
const LINK_ROW_HEIGHT = 30;
const ORPHAN_LOOK_MS = 5000;
const SKELETON_AFTER_MS = 300; // a first read shorter than this never pulses (design §2.4)
const RECORDING_REFRESH_MS = 15000; // a recording's minutes in its strip (design §2.4: no clock every second)

const shortcutHint = () => (window()?.platform === "macos" ? "⌘⇧K" : "Ctrl+Maj+K");
const toneColor = (tone, t) => ({ blocked: t.blocked, muted: t.muted, dim: t.dim })[tone] ?? t.dim;
const focusPane = (pane) => run("pane.focus", { pane });

function storedList(name) {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/**
 * The Cockpit column (layout block `cockpit`, role "panel"): a header with who waits, the Agents
 * section (at most 45 % of the card), then Tâches, then Délégations while there are some, then the
 * pinned Disques footer. It draws what the worker publishes (shared "benni.cockpit.agents",
 * "benni.cockpit.hook", "benni.machines.tasks", "benni.cockpit.delegations", "benni.cockpit.disks")
 * with Herdr's live agents,
 * writes tasks.json for its own clicks through tasks-store.js, and never acts on mod commands.
 */
export class CockpitPanel {
  init(cx) {
    this.width = null;
    this.hovered = null;
    this.listHovered = false;
    this.snapshot = null;
    this.lastSnapshot = null;
    this.firstSeen = new Map();
    this.expanded = new Set(storedList("agents.open"));
    this.restOpen = localStorage.getItem("agents.restOpen") === "true";
    this.hookHintDismissed = localStorage.getItem("hook.hint.dismissed") === "true";
    this.height = null;
    this.contentHeight = null;
    this.tasks = new TasksSection();
    this.tasks.init(cx);
    this.creating = null; // address of the agent whose task is being made
    this.created = null; // { address, id } for the ghost « Tâche 15 créée »
    this.agentErrors = new Map(); // address -> the line under its row
    this.linkMenu = null; // { address, highlighted } while « Lier » is open
    this.linkClosedAt = { address: null, at: 0 };
    this.linkSearch = InputState.new({ placeholder: "Chercher une tâche…" });
    this.linkSearch.on("change", (_e, cx) => {
      if (this.linkMenu) this.linkMenu.highlighted = 0;
      cx.notify();
    });
    this.linkSearch.on("submit", (_e, cx) => this.linkHighlighted(cx));
    this.linkSearch.on("focus", (_e, cx) => { this.linkSearchFocused = true; cx.notify(); });
    this.linkSearch.on("blur", (_e, cx) => { this.linkSearchFocused = false; cx.notify(); });
    this.linkData = null; // what the open « Lier » list shows, for its keys
    this.withoutAgent = {}; // task key -> since when that running task has had no agent
    this.startedAt = Date.now();
    this.strips = new RecordingStrips();
    this.delegations = new DelegationsSection();
    this.micPointer = null; // where the mic button was pressed, so the picker opens under it
    if (checking()) return;
    cx.timer.after(SKELETON_AFTER_MS, (cx) => cx.notify());
    // A running task without agent counts for « Tout reprendre » after 30 s: draw it then.
    cx.timer.every(ORPHAN_LOOK_MS, (cx) => {
      const now = Date.now();
      if (Object.values(this.withoutAgent).some((since) => now - since >= RESUMABLE_AFTER_MS && now - since < RESUMABLE_AFTER_MS + ORPHAN_LOOK_MS)) cx.notify();
    });
    cx.timer.every(ELAPSED_REFRESH_MS, (cx) => {
      if (this.shown()) cx.notify();
    });
    cx.timer.every(RECORDING_REFRESH_MS, (cx) => {
      if (this.shown() && (this.data?.recording.chains ?? []).some((chain) => chain.state === "recording")) cx.notify();
    });
  }

  shown() {
    const node = findNode(layout(), COCKPIT_NODE);
    return Boolean(node && !node.hidden && window()?.visible);
  }

  // The recording chains and leftover folders the worker publishes (shared "benni.cockpit.recording").
  recordingData(now) {
    if (checking()) {
      const sample = recordingSample(now);
      return { chains: sample.chains, leftovers: sample.leftovers };
    }
    const state = shared(RECORDING_KEY);
    return {
      chains: Array.isArray(state?.chains) ? state.chains : [],
      leftovers: Array.isArray(state?.leftovers) ? state.leftovers : [],
    };
  }

  // Everything one render needs, from Herdr and the worker, or the check's sample.
  readData(now) {
    if (checking()) return { ...checkSample(now), recording: this.recordingData(now), delegations: delegationsSample(now) };
    const liveTerminals = terminals();
    const reports = new Map(liveTerminals.map((terminal) => [terminal.address, terminal.report]));
    const model = shared(AGENTS_KEY);
    const spaceOf = new Map(spaces().map((space) => [space.id, space]));
    const targetMachine = spaceOf.get(focused()?.space)?.machine ?? null;
    return {
      agents: agents().map((agent) => ({ ...agent, report: reports.get(agent.address) })),
      model: model && typeof model === "object" ? model : {},
      hook: shared(HOOK_KEY),
      offline: machines().filter((machine) => machine.name && machine.layout === "unavailable").map((machine) => machine.name),
      tasks: tasksCache(),
      targetMachine,
      targetAway: Boolean(targetMachine) && machines().find((machine) => machine.name === targetMachine)?.layout !== "ready",
      terminals: liveTerminals,
      launches: shared(LAUNCHES_KEY) ?? {},
      requests: shared(REQUESTS_KEY) ?? {},
      machines: machines(),
      disks: shared(DISKS_KEY) ?? {},
      recording: this.recordingData(now),
      delegations: shared(DELEGATIONS_KEY) ?? {},
    };
  }

  /**
   * Each task's live agent ({ agent, entry }), as the worker sees it: the agent linked to it, else
   * the live terminal started with its session (a launch or a resume before the link exists).
   */
  liveAgentsOfTasks(data, links) {
    const live = new Map();
    const add = (key, address) => {
      const agent = data.agents.find((candidate) => candidate.address === address);
      if (agent) live.set(key, { agent, entry: data.model[address] });
    };
    for (const [key, address] of Object.entries(links.byTask)) add(key, address);
    for (const [machine, tasks] of Object.entries(tasksByMachine(data.tasks))) {
      for (const task of tasks) {
        const key = taskKey(machine, task.id);
        if (live.has(key) || !task.sessionId) continue;
        const address = sessionTerminal(data.terminals ?? [], task.sessionId);
        if (address) add(key, address);
      }
    }
    return live;
  }

  // « Tout reprendre (n) »: the running tasks without agent nor operation, on ready machines, for 30 s.
  resumableCount(data, liveOf, operations, now) {
    const busyKeys = new Set(Object.entries(operations).filter(([, operation]) => operation.busy).map(([key]) => key));
    const readyMachines = new Set(Object.keys(data.tasks).filter((key) => checking() || machineIsReady(machineOfKey(key))));
    const keys = tasksToResume(tasksByMachine(data.tasks), { linkedKeys: new Set(liveOf.keys()), busyKeys, readyMachines })
      .map(({ machine, id }) => taskKey(machine, id));
    this.withoutAgent = withoutAgentSince(this.withoutAgent, keys, now);
    return checking() ? keys.length : resumableNow(this.withoutAgent, now).length;
  }

  changedAt(agent, now) {
    if (typeof agent.since === "number") return agent.since;
    if (!this.firstSeen.has(agent.address)) this.firstSeen.set(agent.address, now);
    return this.firstSeen.get(agent.address);
  }

  rowsOf(data, now, links) {
    const spaceMachines = new Map(spaces().map((space) => [space.id, space.machine ?? null]));
    const tabsNamed = new Map(spaces().flatMap((space) => space.tabs ?? []).map((tab) => [tab.id, tab.named]));
    const askedAt = {};
    for (const agent of data.agents) {
      const entry = data.model[agent.address];
      if (entry?.ask) askedAt[agent.address] = entry.askAt ?? 0;
    }
    const byAddress = new Map(data.agents.map((agent) => [agent.address, agent]));
    const focusedAddress = data.agents.find((agent) => agent.focused)?.address ?? null;
    return orderAgents(data.agents, { askedAt, focusedAddress }).map(({ address, group }) => {
      const agent = byAddress.get(address);
      return {
        address, group, agent,
        status: agent.status,
        changedAt: this.changedAt(agent, now),
        entry: data.model[address],
        machine: machineOfAgent(agent, spaceMachines),
        tabNamed: tabsNamed.get(agent.tab) ?? false,
        link: links.byAgent[address] ?? null,
        task: this.linkedTask(links.byAgent[address], data.tasks),
      };
    });
  }

  // An agent gone for good (absent from agents() and from the worker's model, which keeps those of
  // machines away) no longer needs its open state remembered.
  forgetGoneAgents(data) {
    const known = new Set([...data.agents.map((agent) => agent.address), ...Object.keys(data.model)]);
    const gone = [...this.expanded].filter((address) => !known.has(address));
    if (gone.length === 0 || data.agents.length === 0) return;
    for (const address of gone) this.expanded.delete(address);
    localStorage.setItem("agents.open", JSON.stringify([...this.expanded]));
  }

  setExpanded(address, open) {
    if (open) this.expanded.add(address);
    else this.expanded.delete(address);
    localStorage.setItem("agents.open", JSON.stringify([...this.expanded]));
  }

  // The list stops moving while the pointer is over it.
  hoverList(hovered, cx) {
    this.listHovered = hovered;
    this.snapshot = hovered ? this.lastSnapshot : null;
    if (!hovered) this.hovered = null;
    cx.notify();
  }

  hoverRow(address, hovered, cx) {
    if (hovered) this.hovered = address;
    else if (this.hovered === address) this.hovered = null;
    cx.notify();
  }

  header(rows, offline, recording, t) {
    const summary = headerSummary(rows, { offline, width: this.width ?? BREAKPOINTS.fullSummary });
    return h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
      .child(h_flex().flex_1().min_w(0).gap(0).items_center().overflow_hidden().text_size(11)
        .child(div().flex_shrink_1().min_w(0).truncate().text_color(summary.urgent ? t.blocked : t.dim).when(summary.urgent, (el) => el.font_semibold()).child(summary.lead))
        .when(Boolean(summary.tail), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(` · ${summary.tail}`))))
      .child(this.claudeButton(t))
      .children([this.micButton(recording, t)].filter(Boolean))
      .child(iconButton("cockpit-close", ICONS.close, `Fermer le Cockpit · ${shortcutHint()}`, t, () => run("layout.hide", { id: COCKPIT_NODE })));
  }

  // « Enregistrer une réunion », macOS only; it waits while a recording runs (design §12.1).
  micButton(recording, t) {
    const mic = micButton(recording.chains, checking() ? "macos" : window()?.platform);
    if (!mic) return null;
    return iconButton("cockpit-record", ICONS.mic, mic.tooltip, t, () => openRecordPicker(this.micPointer), { disabled: mic.disabled })
      .on_mouse_down("left", (event) => { this.micPointer = event.position ?? null; });
  }

  // « + Claude », neutral: always there, it says nothing about state (design §6.1).
  claudeButton(t) {
    return h_flex().id("cockpit-new-claude").h(22).px(8).gap(4).flex_none().items_center().rounded(6).border_1().border_color(t.border)
      .text_size(11.5).font_medium().text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .tooltip("Nouvel agent sur un projet")
      .on_click((_e, cx) => { cx.stop_propagation(); openLaunchDialog(null); })
      .child(svg(ICONS.plus).size(12).flex_none())
      .child("Claude");
  }

  hookNotice(t) {
    return div().px(6).pb(6).child(notice("cockpit-hook-notice", t.accent)
      .child(h_flex().gap(8).items_start()
        .child(div().flex_1().min_w(0).whitespace_normal().child("Les agents ne remplissent pas encore leur suivi."))
        .child(iconButton("cockpit-hook-notice-dismiss", ICONS.close, "Masquer", t, (cx) => {
          this.hookHintDismissed = true;
          localStorage.setItem("hook.hint.dismissed", "true");
          cx.notify();
        })))
      .child(h_flex().child(stepButton("cockpit-hook-install", "Installer…", t.accent, () => openOverlay(HOOK_DIALOG)))));
  }

  machineTag(row, offline, t) {
    if (!row.machine) return null;
    const away = offline.includes(row.machine);
    const text = away ? `${row.machine} · hors ligne` : row.machine;
    if ((this.width ?? Infinity) < BREAKPOINTS.elapsed) {
      return div().id(`agent-machine-${row.address}`).size(6).flex_none().rounded_full().bg(t.muted).tooltip(text);
    }
    return chip(text, t);
  }

  titleTooltip(row) {
    if (row.entry?.readError) return `Suivi illisible : ${row.entry.readError}`;
    if (row.entry && !row.entry.sessionId && isClaudeAgent(row.agent)) return "Session Claude inconnue : aucun fichier de suivi pour ce terminal";
    return null;
  }

  // Line 1's right side: progress and elapsed at rest, the chevron on hover, progress and the open chevron when expanded.
  rowEnd(row, { expanded, hovered, inert, now }, t) {
    const progress = progressOf(row.entry);
    const progressBox = progress
      ? div().w(34).flex_none().flex().justify_end().text_size(11).text_color(progress.complete ? t.dim : t.muted).child(progress.text)
      : null;
    const chevron = (open) => iconButton(`agent-chevron-${row.address}`, open ? ICONS.chevronDown : ICONS.chevronRight, "Détails", t,
      (cx) => { this.setExpanded(row.address, !open); cx.notify(); });
    if (expanded) return [progressBox, chevron(true)].filter(Boolean);
    if (this.created?.address === row.address) {
      return [div().flex_none().text_size(11).text_color(t.dim).child(`Tâche ${this.created.id} créée`)];
    }
    const taskRow = this.sessionTaskRow(row);
    const operation = taskRow ? this.taskView?.operations?.[taskRow.key] ?? null : null;
    const busy = this.linkMenu?.address === row.address || this.creating === row.address || Boolean(operation?.busy)
      || (Boolean(taskRow) && this.tasks.armedPause === taskRow.key);
    if ((hovered || busy) && !inert) {
      const buttons = taskRow ? this.tasks.sessionControls(taskRow, row.agent, operation, t) : row.link ? [] : this.taskButtons(row, t);
      return [...buttons, chevron(false)];
    }
    const showElapsed = (this.width ?? Infinity) >= BREAKPOINTS.elapsed;
    const elapsedBox = showElapsed ? div().w(28).flex_none().flex().justify_end().text_size(11).text_color(t.dim).child(elapsedText(now - row.changedAt)) : null;
    return [progressBox, elapsedBox].filter(Boolean);
  }

  agentRow(row, { dense, ghost, offline, now }, t) {
    const { address, agent, entry } = row;
    const away = Boolean(row.machine) && offline.includes(row.machine);
    const inert = ghost || away;
    const expanded = !inert && this.expanded.has(address);
    const hovered = this.hovered === address;
    const waiting = row.group === "waiting";
    const twoLines = !dense || expanded;
    const title = rowTitle(agent, entry, row.tabNamed);
    const detail = rowDetail(agent, entry);
    const tooltip = this.titleTooltip(row);
    const lineOne = h_flex().h(twoLines ? 22 : ROW_HEIGHT.dense - 4).gap(8).items_center()
      .child(statusColumn(statusMark(markOf(agent, entry), t)))
      .child(div().id(`agent-title-${address}`).flex_1().min_w(0).truncate().text_size(12.5)
        .when(title.fallback, (el) => el.text_color(t.muted))
        .when(!title.fallback, (el) => el.font_medium().text_color(t.foreground))
        .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
        .child(title.text))
      .children(this.rowEnd(row, { expanded, hovered, inert, now }, t));
    const asking = Boolean(entry?.ask);
    const lineTwo = h_flex().h(18).pl(ROW_INDENT).gap(5).items_center()
      .child(spaceMark(agent.space, agent.space_name))
      .when(Boolean(row.task), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${row.task.id} ·`)))
      .child(div().id(`agent-detail-${address}`).flex_1().min_w(0).truncate().text_size(11.5).text_color(toneColor(detail.tone, t))
        .when(asking && !inert, (el) => el.cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); this.setExpanded(address, true); cx.notify(); }))
        .child(detail.text))
      .when(Boolean(row.link?.sessionChanged && row.task) && !inert, (el) => el.children(this.sessionChangedChip(row, t)))
      .children([this.machineTag(row, offline, t)].filter(Boolean));
    const highlighted = agent.focused && !inert;
    const fill = highlighted ? t.selected : waiting ? t.blocked + ALERT_FILL : null;
    const error = this.agentErrors.get(address);
    const taskRow = this.sessionTaskRow(row);
    const taskLines = taskRow && !inert && this.taskView ? this.tasks.sessionLines(taskRow, this.taskView, t) : [];
    const body = v_flex().id(`agent-${address}`).relative().flex_none().px(10).py(2).rounded(7)
      .child(lineOne)
      .when(twoLines, (el) => el.child(lineTwo))
      .when(Boolean(error) && !inert, (el) => el.child(div().pl(ROW_INDENT).pb(2).text_size(11).text_color(t.ansi1).whitespace_normal().child(error)))
      .children(taskLines);
    if (inert) {
      return body.opacity(ghost ? 0.4 : 0.5).when(!expanded && Boolean(fill), (el) => el.bg(fill)).when(waiting, (el) => el.child(alertBar(t)));
    }
    const live = body.cursor_pointer()
      .on_hover((isHovered, cx) => this.hoverRow(address, isHovered, cx))
      .on_click(() => focusPane(agent.pane));
    if (expanded) {
      return v_flex().id(`agent-card-${address}`).relative().flex_none().rounded(8).border_1()
        .border_color(waiting ? t.blocked + "40" : t.border).bg(highlighted ? t.selected : waiting ? t.blocked + ALERT_FILL : t.surface)
        .when(waiting, (el) => el.child(alertBar(t)))
        .child(live.hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
        .child(this.agentDetail(row, now, t));
    }
    return live
      .when(Boolean(fill), (el) => el.bg(fill))
      .when(!highlighted, (el) => el.hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected)))
      .when(waiting, (el) => el.child(alertBar(t)));
  }

  /** The task its session works on, as a Tâches row ({ key, machine, task, status }), or null. */
  sessionTaskRow(row) {
    if (!row.link || !row.task) return null;
    return { key: row.link.key, machine: splitTaskKey(row.link.key).machine, task: row.task, status: row.task.status };
  }

  linkedTask(link, cache) {
    if (!link) return null;
    const { machine, id } = splitTaskKey(link.key);
    return cache[machine]?.tasks?.find((task) => task.id === id) ?? null;
  }

  // « + tâche »: the agent's task, in progress, with its title, session, terminal, folder and branch.
  addTaskFor(row, cx) {
    const { address, agent, entry } = row;
    const machine = row.machine ?? null;
    const key = machine ?? "";
    const pane = panes().find((candidate) => candidate.pane === agent.pane);
    const title = rowTitle(agent, entry, row.tabNamed).text;
    this.creating = address;
    this.agentErrors.delete(address);
    cx.notify();
    cx.spawn(async (cx) => {
      const now = new Date().toISOString();
      let created = null;
      try {
        await changeTasks(machine, (file) => {
          const made = createTask(file, {
            title, status: "running", machine: key, now, sessionId: entry?.sessionId ?? null, terminal: bareTerminal(machine, address),
            folder: pane?.cwd ?? "", branch: pane?.branch ?? "", order: topOfGroup(tasksCache(), key, file, "running"),
          });
          created = made.task;
          return made.file;
        });
        this.created = { address, id: created.id };
        cx.timer.after(CREATED_SHOWN_MS, (cx) => {
          if (this.created?.address === address) { this.created = null; cx.notify(); }
        });
      } catch (error) {
        this.agentErrors.set(address, writeFailureText(error?.message ?? String(error), "Tâche non créée"));
      } finally {
        this.creating = null;
        cx.notify();
      }
    });
  }

  writeForAgent(row, write, cx) {
    this.agentErrors.delete(row.address);
    cx.spawn(async (cx) => {
      try {
        await write(new Date().toISOString());
      } catch (error) {
        this.agentErrors.set(row.address, writeFailureText(error?.message ?? String(error)));
        cx.notify();
      }
    });
  }

  // « Lier »: the task goes in progress (when it was not) with the agent's session and terminal.
  linkTo(row, task, cx) {
    this.linkMenu = null;
    this.linkSearch.blur();
    cx.notify();
    const machine = row.machine ?? null;
    const key = machine ?? "";
    this.writeForAgent(row, (now) => changeTasks(machine, (file) => {
      const topOrder = topOfGroup(tasksCache(), key, file, "running");
      const link = { sessionId: row.entry?.sessionId ?? null, terminal: bareTerminal(machine, row.address), topOrder };
      return { ...file, tasks: file.tasks.map((candidate) => (candidate.id === task.id ? transition(candidate, "link", now, link) : candidate)) };
    }, now), cx);
  }

  relink(row, cx) {
    const machine = row.machine ?? null;
    const sessionId = row.entry?.sessionId ?? null;
    this.writeForAgent(row, (now) => changeTask(machine, row.task.id, (task) => transition(task, "relink", now, { sessionId, terminal: bareTerminal(machine, row.address) })), cx);
  }

  openLink(row, cx) {
    const justClosed = this.linkClosedAt.address === row.address && Date.now() - this.linkClosedAt.at < 300;
    if (this.linkMenu?.address === row.address || justClosed) {
      this.linkMenu = null;
    } else {
      this.linkMenu = { address: row.address, highlighted: 0 };
      this.linkSearch.set_value("");
      this.linkSearch.focus();
    }
    cx.notify();
  }

  linkHighlighted(cx) {
    const open = this.linkData;
    if (!open || !this.linkMenu) return;
    const task = open.candidates[this.linkMenu.highlighted];
    if (task) this.linkTo(open.row, task, cx);
  }

  onLinkKey(event, cx) {
    const open = this.linkData;
    if (!open || !this.linkMenu) return;
    const count = Math.min(open.candidates.length, 50);
    if (event.key === "down" && count > 0) this.linkMenu.highlighted = (this.linkMenu.highlighted + 1) % count;
    else if (event.key === "up" && count > 0) this.linkMenu.highlighted = (this.linkMenu.highlighted - 1 + count) % count;
    else if (event.key === "enter") return this.linkHighlighted(cx);
    else if (event.key === "escape") { this.linkMenu = null; this.linkSearch.blur(); }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  linkPopup(row, t) {
    const machineKey = row.machine ?? "";
    const cache = this.data?.tasks ?? {};
    const linked = new Set(Object.keys(this.links?.byTask ?? {}));
    const candidates = linkCandidates(machineKey, cache[machineKey]?.tasks ?? [], linked, this.linkSearch.value());
    this.linkData = { row, candidates };
    const highlighted = this.linkMenu?.highlighted ?? 0;
    const list = candidates.length === 0
      ? [div().p(8).text_size(11.5).text_color(t.dim).whitespace_normal().child("Aucune tâche à lier sur cette machine. « + tâche » en crée une.")]
      : candidates.map((task, index) => popupRow(`agent-link-${row.address}-${task.id}`, t, { highlighted: index === highlighted, onPress: (cx) => this.linkTo(row, task, cx) })
        .child(div().w(18).flex_none().flex().justify_end().text_size(10.5).text_color(t.dim).child(String(task.id)))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(task.title || "Sans titre"))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(statusWord(task.status))));
    return popupSurface(`agent-link-${row.address}`, t).w(300)
      .on_mouse_down_out((_e, cx) => {
        this.linkMenu = null;
        this.linkClosedAt = { address: row.address, at: Date.now() };
        cx.notify();
      })
      .on_key_down((event, cx) => this.onLinkKey(event, cx))
      .child(h_flex().h(30).flex_none().px(8).gap(6).items_center().rounded(6).border_1().border_color(this.linkSearchFocused ? t.accent + "80" : t.input).bg(t.background)
        .child(svg(ICONS.search).size(12).flex_none().text_color(t.dim))
        .child(Input.new(this.linkSearch).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
      .child(v_flex().id(`agent-link-list-${row.address}`).max_h(LINK_ROWS_SHOWN * LINK_ROW_HEIGHT).overflow_y_scroll().gap(2).children(list));
  }

  // « + tâche » and « Lier » for an agent that works on no task.
  taskButtons(row, t) {
    const create = stepButton(`agent-new-task-${row.address}`, "+ tâche", t.muted, (cx) => this.addTaskFor(row, cx), { busy: this.creating === row.address ? "Création…" : null });
    const trigger = stepButton(`agent-link-button-${row.address}`, "Lier", t.muted, (cx) => this.openLink(row, cx));
    const link = Popup.new(`agent-link-popup-${row.address}`, trigger).anchor("top_right")
      .when(this.linkMenu?.address === row.address, (el) => el.content(this.linkPopup(row, t)));
    return [create, link];
  }

  sessionChangedChip(row, t) {
    return [
      chip("session changée", t, { color: t.ansi3 }),
      div().id(`agent-relink-${row.address}`).flex_none().text_size(11).text_color(t.accent).cursor_pointer()
        .hover((s) => s.underline())
        .tooltip(`/clear a démarré une nouvelle conversation. Relier la tâche ${row.task.id} à celle-ci ?`)
        .on_click((_e, cx) => { cx.stop_propagation(); this.relink(row, cx); })
        .child("Relier"),
    ];
  }

  // The detail's last line: « Tâche 12 · projet · branche » with Pause and Terminer, or « + tâche » and « Lier ».
  taskFooter(row, t) {
    const taskRow = this.sessionTaskRow(row);
    if (!taskRow) return h_flex().gap(6).items_center().children(row.link ? [] : this.taskButtons(row, t));
    const parts = [`Tâche ${row.task.id}`, row.task.project, row.task.branch].filter(Boolean);
    const operation = this.taskView?.operations?.[taskRow.key] ?? null;
    return h_flex().gap(6).items_center()
      .child(div().id(`agent-task-${row.address}`).flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(parts.join(" · ")))
      .children(this.tasks.sessionControls(taskRow, row.agent, operation, t));
  }

  blockLabel(text, color, t) {
    return div().text_size(10.5).font_semibold().text_color(color).child(text);
  }

  agentDetail(row, now, t) {
    const { address, agent, entry } = row;
    const blocks = [];
    if (entry?.ask) {
      blocks.push(v_flex().gap(6)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).child(this.blockLabel(`Question · ${agoText(now - (entry.askAt ?? now))}`, t.blocked, t)))
          .child(iconButton(`agent-copy-${address}`, ICONS.copy, "Copier la question", t, (cx) => cx.write_to_clipboard(entry.ask))))
        .child(div().id(`agent-question-${address}`).max_h(QUESTION_BOX).overflow_y_scroll().text_size(12).line_height("17px")
          .text_color(t.foreground).whitespace_normal().child(entry.ask))
        .child(h_flex().child(stepButton(`agent-answer-${address}`, "Répondre dans le terminal", t.accent, () => focusPane(agent.pane)))));
    }
    if (entry?.report?.lines?.length) {
      blocks.push(v_flex().gap(4)
        .child(this.blockLabel(`Compte rendu · ${agoText(now - (entry.reportAt ?? now))}`, t.muted, t))
        .child(div().id(`agent-report-${address}`).max_h(QUESTION_BOX).overflow_y_scroll().text_size(11.5).line_height("17px")
          .text_color(t.muted).whitespace_normal().child(entry.report.lines.join("\n"))));
    }
    const steps = entry?.steps;
    if (steps?.total > 0) {
      blocks.push(v_flex().gap(4)
        .child(h_flex().gap(6).items_center()
          .child(svg(ICONS.listChecks).size(12).flex_none().text_color(t.muted))
          .child(this.blockLabel(`Étapes ${steps.done}/${steps.total}`, t.muted, t))
          .child(bar(`agent-steps-bar-${address}`, (100 * steps.done) / steps.total, t, { height: 3 })))
        .child(v_flex().id(`agent-steps-${address}`).max_h(CHECKLIST_BOX).overflow_y_scroll()
          .children(steps.items.map((item, index) => this.checklistItem(item, index === steps.currentIndex, t)))));
    }
    if (blocks.length === 0) {
      blocks.push(div().text_size(11.5).text_color(t.dim).whitespace_normal().child("Pas encore de suivi : l'agent n'a rien écrit dans le contrat."));
    }
    blocks.push(this.taskFooter(row, t));
    return v_flex().pl(DETAIL_INDENT).pr(10).pt(4).pb(10).gap(10).children(blocks);
  }

  checklistItem(item, current, t) {
    const glyph = item.done ? "✓" : current ? "›" : "○";
    return h_flex().h(20).flex_none().gap(6).items_center().text_size(11.5)
      .child(div().w(12).flex_none().text_color(current ? t.foreground : t.dim).child(glyph))
      .child(div().flex_1().min_w(0).truncate()
        .when(item.done, (el) => el.text_color(t.dim).line_through())
        .when(current, (el) => el.text_color(t.foreground).font_medium())
        .when(!item.done && !current, (el) => el.text_color(t.muted))
        .child(item.text));
  }

  foldLine(count, t) {
    return h_flex().id("agents-rest").h(FOLD_LINE_HEIGHT).flex_none().px(10).gap(6).items_center().rounded(7)
      .cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .on_click((_e, cx) => {
        this.restOpen = !this.restOpen;
        localStorage.setItem("agents.restOpen", String(this.restOpen));
        cx.notify();
      })
      .child(statusColumn(svg(this.restOpen ? ICONS.chevronDown : ICONS.chevronRight).size(12).text_color(t.muted)))
      .child(div().flex_none().text_size(11).font_semibold().text_color(t.muted).child("Au repos"))
      .child(countPill(count, t));
  }

  offlineLine(name, t) {
    return h_flex().h(NOTICE_LINE_HEIGHT).flex_none().px(10).gap(8).items_center()
      .child(statusColumn(div().size(7).rounded_full().border_1().border_dashed().border_color(t.dim)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`${name} hors ligne · ses agents reviendront à la reconnexion`));
  }

  emptyState(t) {
    return h_flex().h(44).flex_none().px(16).gap(10).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.muted).child("Aucun agent pour l'instant."))
      .child(stepButton("cockpit-empty-claude", "+ Claude", t.accent, () => openLaunchDialog(null)));
  }

  agentsList(view, data, { now, cap = null, forceDense = null }, t) {
    const ghosts = new Set(view.ghosts);
    const extra = (view.resting.length ? FOLD_LINE_HEIGHT + ROW_HEIGHT.gap : 0) + data.offline.length * (NOTICE_LINE_HEIGHT + ROW_HEIGHT.gap);
    const drawn = this.restOpen ? [...view.shown, ...view.resting] : view.shown;
    const dense = forceDense ?? usesDenseRows(drawn, cap, extra);
    const draw = (row) => this.agentRow(row, { dense: dense && row.group === "rest", ghost: ghosts.has(row.address), offline: data.offline, now }, t);
    return v_flex().p(ROW_HEIGHT.listPadding).gap(ROW_HEIGHT.gap)
      .when(view.shown.length + view.resting.length === 0, (el) => el.child(this.emptyState(t)))
      .children(view.shown.map(draw))
      .when(view.resting.length > 0, (el) => el.child(this.foldLine(view.resting.length, t)))
      .when(this.restOpen, (el) => el.children(view.resting.map(draw)))
      .children(data.offline.map((name) => this.offlineLine(name, t)));
  }

  // The check draws every state at once: the sample's list (expanded, hovered, ghost, fold open),
  // the same list in dense rows, the empty state, the « Lier » list (a popup's content is not
  // checked), and the primitives no slice shows yet.
  checkViews(view, data, now, t) {
    const ghostRow = { ...view.shown[view.shown.length - 1], address: data.ghost };
    const withGhost = { ...view, shown: [...view.shown, ghostRow], ghosts: [data.ghost] };
    return [
      this.agentsList(withGhost, data, { now }, t),
      this.agentsList(view, data, { now, forceDense: true }, t),
      this.agentsList({ shown: [], resting: [], ghosts: [] }, { ...data, offline: [] }, { now }, t),
      ...view.shown.filter((row) => row.address === data.hovered).map((row) => this.linkPopup(row, t)),
      confirmCard("cockpit-check-confirm", t)
        .child(div().text_size(12).child("Supprimer le worktree ?"))
        .child(h_flex().gap(8).child(textButton("cockpit-check-plain", "Annuler", "plain", t, () => {}))
          .child(textButton("cockpit-check-primary", "Lancer", "primary", t, () => {}, { disabled: true }))),
    ];
  }

  /** { title, taskId, pane } of the agent that asked for a delegation: live, else its task by session. */
  delegationRequester(row, data, links) {
    const agent = data.agents.find((candidate) => candidate.address === row.fromAddress);
    const task = (agent ? this.linkedTask(links.byAgent[agent.address], data.tasks) : null)
      ?? (row.session ? (tasksByMachine(data.tasks)[row.requester] ?? []).find((candidate) => candidate.sessionId === row.session) : null)
      ?? null;
    return { title: data.model[row.fromAddress]?.title || task?.title || "", taskId: task?.id ?? null, pane: agent?.pane ?? null };
  }

  delegationsSection(data, links, now, t) {
    const view = delegationsView(data.delegations, { now, offline: data.offline });
    if (!view) return [];
    if (checking() && this.delegations.open.size === 0) {
      this.delegations.open = new Set(view.rows.filter((row) => row.mark === "running" || row.mark === "failed").map((row) => row.key));
      this.delegations.armed = view.rows.find((row) => row.mark === "running")?.key ?? null;
    }
    return [
      div().h(1).mx(10).my(4).flex_none().bg(t.border),
      this.delegations.render(view, { now, describe: (row) => this.delegationRequester(row, data, links), focusAgent: focusPane }, t),
    ];
  }

  // The Agents list's height: its content, at most AGENTS_SHARE of the card's body (design §4.3).
  agentsCap() {
    if (!this.height) return null;
    return Math.max(ROW_HEIGHT.normal * 2, AGENTS_SHARE * (this.height - HEADER_HEIGHT));
  }

  render() {
    const t = theme();
    const now = Date.now();
    const data = this.readData(now);
    const links = linkAgents(linkInputs(data.agents, data.model), tasksByMachine(data.tasks));
    this.data = data;
    this.links = links;
    const rows = this.rowsOf(data, now, links);
    const view = listView(rows, { snapshot: this.listHovered ? this.snapshot : null, now });
    if (!this.listHovered) this.lastSnapshot = view.snapshot;
    if (!this.listHovered && !checking()) this.forgetGoneAgents(data);
    if (checking()) {
      this.expanded = new Set(data.expanded);
      this.hovered = data.hovered;
      this.restOpen = true;
      this.linkMenu = { address: data.hovered, highlighted: 0 };
      this.tasks.hovered = data.hoveredTask;
      this.tasks.menu = data.hoveredTask;
      this.tasks.open = new Set([data.openTask]);
      this.tasks.folded = new Set();
      this.tasks.addFocused = true;
      this.tasks.addError = "Tâche non créée : wsl n'est pas connectée";
      this.tasks.errors = new Map([["|17", "tasks.json change sans cesse : réessaie."]]);
      this.tasks.checkHovered = new Set(data.hoveredTasks);
      this.tasks.armedPause = data.armedPause;
      this.tasks.cards = new Map(data.cardTasks.map((key) => [key, { checkId: null, cleanId: null }]));
    }
    const liveOf = this.liveAgentsOfTasks(data, links);
    const operations = taskOperations(data.launches, data.requests);
    const busyKeys = Object.keys(operations).filter((key) => operations[key].busy);
    const tasksView = {
      now, width: this.width ?? Infinity, cache: data.tasks, rows: taskRows(data.tasks), withSession: new Set([...liveOf.keys(), ...busyKeys]),
      offline: data.offline, targetMachine: data.targetMachine, targetAway: data.targetAway, forceSkeleton: false,
      operations, launches: data.launches, resumable: this.resumableCount(data, liveOf, operations, now),
      resumeAll: Object.values(data.launches).find((entry) => entry?.kind === "resume-all" && entry.state === "running") ?? null,
    };
    this.taskView = checking() ? { ...tasksView, ...data.tasksView } : tasksView;
    const showHookNotice = needsHookNotice(data.agents, data.hook, this.hookHintDismissed);
    const cap = this.agentsCap();
    const listContent = checking()
      ? v_flex().children(this.checkViews(view, data, now, t))
      : this.agentsList(view, data, { now, cap }, t);
    const drawnRows = view.shown.length + (this.restOpen ? view.resting.length : 0);
    const estimated = drawnRows * (ROW_HEIGHT.normal + ROW_HEIGHT.gap) + this.expanded.size * EXPANDED_ESTIMATE + 2 * ROW_HEIGHT.listPadding;
    const content = this.contentHeight ?? estimated;
    const listHeight = cap === null ? content : Math.min(content, cap);
    return v_flex().id("cockpit").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background)
      .border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => {
        const zoom = settings()?.zoom || 1;
        const width = size.width / zoom;
        const height = size.height / zoom;
        if (width !== this.width || height !== this.height) { this.width = width; this.height = height; cx.notify(); }
      })
      .child(this.header(rows, data.offline, data.recording, t))
      .children([this.strips.render({ ...data.recording, now, opened: checking() }, t)].filter(Boolean))
      .child(sectionTitle("Agents", t, { count: data.agents.length }))
      .when(showHookNotice, (el) => el.child(this.hookNotice(t)))
      .child(div().id("cockpit-agents-hover").h(listHeight).flex_none().flex().flex_col()
        .on_hover((hovered, cx) => this.hoverList(hovered, cx))
        .child(scrollBody("cockpit-agents", v_flex().child(listContent.id("cockpit-agents-content").flex_none().on_size_change((size, cx) => {
          const height = size.height / (settings()?.zoom || 1);
          if (height !== this.contentHeight) { this.contentHeight = height; cx.notify(); }
        })), { alwaysBar: content > listHeight })))
      .child(div().h(1).mx(10).my(4).flex_none().bg(t.border))
      .child(this.tasks.render(this.taskView, t))
      .children(this.delegationsSection(data, links, now, t))
      .child(div().h(1).mx(10).my(4).flex_none().bg(t.border))
      .child(disksSection(diskRows({ machines: data.machines, disks: data.disks, now }), t, { pulse: checking() || now - this.startedAt >= SKELETON_AFTER_MS }));
  }
}


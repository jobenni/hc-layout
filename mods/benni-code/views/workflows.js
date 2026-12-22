// The « Workflows » tab of the right panel: the runs of the shown thread (or of all), one run's phases and
// agents, and one agent's conversation. The engine only reads them: nothing here changes a run.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { goTo, openThread, shownThread, writeInComposer } from "../client-navigation.js";
import { badge, button, emptyState, iconButton, label, notice, scrollArea, segmented, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { ago, clock, duration, modelName, plural, tokenCount } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { codeBlock } from "../ui/markdown.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";
import { PANEL, isShownNode } from "./chat-panels.js";
import { panelFrame, toolbar } from "./diff-tabs.js";
import { Transcript } from "./chat-transcript.js";
import { AGENT_STATES, FILTERS, RUN_STATES, canResume, elapsed, filteredRuns, phaseSummary, resultText, resumePrompt, runFacts, waitingRuns, workflowNames } from "./workflows-model.js";

const LIVE_CHECK_MS = 3000;
const TRANSCRIPT_ROWS = 60;
const RESULT_MAX = 20000;
const RUNS_SHOWN = 60;

const mark = (state, t, size = 14) => (state.icon === null ? spinner(size, t.info) : icon(state.icon, size, t[state.tone]));

export class WorkflowsScreen {
  constructor(engine) {
    this.engine = engine;
    this.everyThread = false;
    this.filter = "all";
    /** The only workflow listed, by name; null for all. */
    this.name = null;
    this.menu = null;
    /** The run open: { thread, id }, or null for the list. */
    this.run = null;
    /** The agent open in that run: { id, revision, transcript, problem }, or null. */
    this.agent = null;
    this.open = new Set();
    this.limit = TRANSCRIPT_ROWS;
  }

  init(cx) {
    this.thread = shownThread();
    this.engine.follow(cx, () => ["shell", this.listTopic, ...(this.run ? [this.runTopic] : [])]);
    cx.timer.every(LIVE_CHECK_MS, (cx) => {
      if (!isShownNode(PANEL)) return;
      if (this.agent && this.agentFacts?.state === "running") this.loadTranscript(cx);
      if (this.isLive) cx.notify();
    });
  }

  get listTopic() { return `workflows:${this.everyThread ? "" : this.thread ?? ""}`; }
  get runTopic() { return `workflow:${this.run.thread}/${this.run.id}`; }
  get detail() { return this.run ? this.engine.topic(this.runTopic) : null; }
  get agentFacts() { return this.agent ? this.detail?.phases.flatMap(({ agents }) => agents).find(({ id }) => id === this.agent.id) ?? null : null; }
  get isLive() { return this.run ? this.detail?.status === "running" : (this.engine.topic(this.listTopic)?.runs ?? []).some(({ status }) => status === "running"); }

  moved(cx) {
    if (shownThread() === this.thread) return;
    this.thread = shownThread();
    if (this.everyThread) return;
    this.closeRun();
    this.engine.refollow(cx);
  }

  command(name, cx) {
    if (name === "workflows-all") this.showEveryThread(true, cx);
  }

  showEveryThread(everyThread, cx) {
    this.everyThread = everyThread;
    this.closeRun();
    this.engine.refollow(cx);
    cx.notify();
  }

  openRun({ thread, id }, cx) {
    this.run = { thread, id };
    this.open.clear();
    this.engine.refollow(cx);
    cx.notify();
  }

  closeRun() {
    this.closeAgent();
    this.run = null;
  }

  openAgent(id, cx) {
    this.closeAgent();
    this.agent = { id, revision: null, transcript: new Transcript(), problem: null };
    this.loadTranscript(cx);
    cx.notify();
  }

  closeAgent() {
    this.agent?.transcript.release();
    this.agent = null;
    this.limit = TRANSCRIPT_ROWS;
  }

  loadTranscript(cx) {
    const { agent, run } = this;
    if (agent.loading) return;
    agent.loading = true;
    cx.spawn(async (cx) => {
      try {
        const { revision, items } = await this.engine.rpc("workflow.transcript", { ...run, agent: agent.id, ...(agent.revision ? { revision: agent.revision } : {}) });
        if (this.agent !== agent) return;
        agent.revision = revision;
        agent.problem = null;
        if (items) agent.transcript.show(items, this.engine.shell?.threads.find(({ id }) => id === run.thread)?.folder ?? "", cx);
      } catch (error) {
        agent.problem = error.message;
      }
      agent.loading = false;
      cx.notify();
    });
  }

  render() {
    const t = tokens();
    const body = this.agent ? this.transcript(t) : this.run ? this.runView(t) : this.list(t);
    return panelFrame("workflows", t, [
      ...(this.run ? [this.bar(t)] : []),
      ...(this.engine.problem !== null ? [div().p(12).child(notice("engine-problem", this.engine.problem, "warning", t))] : []),
      body,
    ], this.engine);
  }

  bar(t) {
    const back = (cx) => {
      if (this.agent) this.closeAgent();
      else { this.closeRun(); this.engine.refollow(cx); }
      cx.notify();
    };
    const title = this.agent ? this.agentFacts?.label ?? "Agent" : this.detail?.name ?? "Workflow";
    return toolbar("workflows-bar", t).gap(8)
      .child(iconButton("workflows-back", "arrow-left", this.agent ? "Revenir au workflow" : "Revenir à la liste", t, back, { size: 26, glyph: 14 }))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(title));
  }

  list(t) {
    const answer = this.engine.topic(this.listTopic);
    const wrong = this.engine.topicProblem(this.listTopic);
    const everyThread = this.everyThread || !this.thread;
    const scopes = [{ id: false, label: "Ce thread" }, { id: true, label: "Tous les threads" }];
    const controls = h_flex().px(12).py(10).gap(8).flex_none().flex_wrap().items_center().justify_between()
      .child(this.thread ? segmented("workflow-scope", scopes, this.everyThread, t, (id, cx) => this.showEveryThread(id, cx)) : div().text_color(t.muted).child("Tous les threads"))
      .child(h_flex().gap(6).items_center().child(this.nameMenu(answer?.runs ?? [], t)).child(segmented("workflow-filter", FILTERS, this.filter, t, (id, cx) => { this.filter = id; cx.notify(); })));
    const waiting = waitingRuns(answer?.runs ?? [], this.engine.shell?.threads ?? []);
    const page = v_flex().flex_1().min_h(0).child(controls)
      .when(waiting.length > 0, (el) => el.child(v_flex().px(12).pb(8).gap(6).flex_none().children(waiting.map(({ thread, title, text }) => notice(`waiting-${thread}`, `« ${title} » ${text}, et son workflow attend.`, "warning", t, { action: thread === this.thread ? null : button(`waiting-open-${thread}`, "Répondre", "outline", t, () => openThread(thread), { height: 24 }) })))));
    if (wrong) return page.child(div().px(12).child(notice("workflows-problem", wrong, "error", t)));
    if (!answer) return page.child(v_flex().px(16).gap(20).children([210, 260, 190].map((width) => v_flex().gap(8).child(skeletonLine(width, t, 12)).child(skeletonLine(140, t)))));
    const runs = filteredRuns(answer.runs, this.filter, this.name).slice(0, RUNS_SHOWN);
    if (runs.length === 0) {
      return page.child(answer.runs.length > 0
        ? emptyState("no-run-match", "workflow", "Rien dans ce filtre", "Choisis « Tous » pour revoir les autres exécutions.", t)
        : emptyState("no-run", "workflow", "Aucun workflow", everyThread ? "Quand Claude enchaîne des agents avec l'outil Workflow, ils apparaissent ici." : "Ce thread n'a lancé aucun workflow.", t));
    }
    const now = Date.now();
    return page.child(scrollArea("workflow-runs", v_flex().px(8).pb(16).gap(2).children(runs.map((run) => this.runRow(run, now, t)))));
  }

  nameMenu(runs, t) {
    const names = workflowNames(runs);
    if (names.length < 2 && this.name === null) return div();
    const close = (cx) => { this.menu = null; cx.notify(); };
    const pick = (name) => (cx) => { this.name = name; cx.notify(); };
    const face = button("workflow-name", this.name ?? "Tous les workflows", "ghost", t, (cx) => { this.menu = this.menu === "name" ? null : "name"; cx.notify(); }, { height: 24, trailing: "chevron-down" }).max_w(190);
    return popover("workflow-name-menu", face, this.menu === "name" ? menuSurface("workflow-names", t, [{ label: "Tous les workflows", checked: this.name === null, run: pick(null) }, "separator", ...names.map(({ name, count }) => ({ label: name, value: String(count), checked: name === this.name, run: pick(name) }))], close, { width: 260, tallest: 320 }) : null, close, { corner: "top_right" });
  }

  /** The whole session stops: Claude has no way to end one workflow from outside. */
  askStop(cx) {
    this.menu = "stop";
    cx.notify();
  }

  /** Written, not sent: the person reads it first. */
  prepareResume(run) {
    const text = resumePrompt(run);
    if (this.run.thread === this.thread) writeInComposer(text);
    else goTo({ kind: "thread", id: this.run.thread, draft: text });
  }

  /** What can be done about the run open: stop it, or ask Claude to go on with it. */
  runAction(run, t) {
    const thread = this.engine.shell?.threads.find(({ id }) => id === this.run.thread);
    if (!thread || thread.status.kind === "elsewhere") return [];
    const close = (cx) => { this.menu = null; cx.notify(); };
    if (canResume(run)) return [button("run-resume", "Reprendre", "outline", t, () => this.prepareResume(run), { height: 24, icon: "play", hint: "Prépare le message, à toi de l'envoyer" })];
    if (run.status !== "running") return [];
    return [popover("run-stop-menu", button("run-stop", "Arrêter", "danger", t, (cx) => this.askStop(cx), { height: 24, icon: "square" }), this.menu === "stop" ? menuSurface("run-stop-items", t, [
      { title: "Toute la session du thread s'arrête" },
      { label: "Arrêter", icon: "circle-stop", danger: true, run: (cx) => this.engine.act(cx, "thread.stop", { id: this.run.thread }) },
      { label: "Laisser tourner", icon: "undo-2", run: () => {} },
    ], close, { width: 250 }) : null, close, { corner: "top_right" })];
  }

  runRow(run, now, t) {
    const thread = this.everyThread || !this.thread ? this.engine.shell?.threads.find(({ id }) => id === run.thread) : null;
    const state = RUN_STATES[run.status];
    return v_flex().id(`run-${run.id}`).w_full().flex_none().px(10).py(10).gap(4).rounded(RADIUS.lg).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => this.openRun(run, cx))
      .child(h_flex().gap(8).items_center().child(mark(state, t)).child(label(run.name).font_medium())
        .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(run.startedAt ? ago(run.startedAt, now) : "")))
      .when(run.description !== "", (el) => el.child(div().pl(22).truncate().text_color(t.muted).child(run.description)))
      .child(div().pl(22).truncate().text_size(TEXT.note).text_color(t.faint).child([state.label, runFacts(run, now)].join(" · ")))
      .when(Boolean(thread), (el) => el.child(h_flex().pl(22).gap(5).items_center().text_size(TEXT.note).text_color(t.faint).child(icon("message-square", 12)).child(label(thread?.title ?? ""))));
  }

  runView(t) {
    const { detail } = this;
    const wrong = this.engine.topicProblem(this.runTopic);
    if (wrong) return div().p(12).child(notice("run-problem", wrong, "error", t));
    if (!detail) return v_flex().p(16).gap(12).child(skeletonLine(240, t, 14)).child(skeletonLine(180, t)).child(skeletonLine(260, t));
    const now = Date.now();
    const state = RUN_STATES[detail.status];
    const result = resultText(detail.result);
    const head = v_flex().w_full().flex_none().gap(8).pb(6)
      .child(h_flex().gap(8).items_center().child(badge(state.label, t[state.tone], { icon: state.icon })).child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.muted).child(detail.startedAt ? `Lancé à ${clock(detail.startedAt, now)}` : ""))
        .children(this.runAction(detail, t))
        .when(this.run.thread !== this.thread, (el) => el.child(button("open-run-thread", "Ouvrir le thread", "outline", t, () => openThread(this.run.thread), { height: 24 }))))
      .when(detail.description !== "", (el) => el.child(div().w_full().whitespace_normal().text_color(t.muted).child(detail.description)))
      .child(div().text_size(TEXT.note).text_color(t.faint).child(runFacts(detail, now)));
    const page = v_flex().p(14).gap(12).child(head)
      .when(Boolean(detail.error), (el) => el.child(codeBlock("run-error", detail.error ?? "", t, { title: "erreur", tallest: 140, tint: t.error })))
      .children(detail.phases.map((phase, index) => this.phase(phase, index, now, t)))
      .when(result !== "", (el) => el.child(this.folded("result", "Résultat", () => codeBlock("run-result", result.length > RESULT_MAX ? `${result.slice(0, RESULT_MAX)}\n…` : result, t, { title: "json" }), t)))
      .when(detail.logs.length > 0, (el) => el.child(this.folded("logs", `Journal (${detail.logs.length})`, () => codeBlock("run-logs", detail.logs.map(resultText).join("\n"), t, { title: "journal" }), t)));
    return scrollArea("workflow-run", page);
  }

  folded(key, title, content, t) {
    const open = this.open.has(key);
    return v_flex().w_full().flex_none().gap(6)
      .child(h_flex().id(`fold-${key}`).h(28).px(4).gap(6).items_center().rounded(RADIUS.md).font_medium().text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_event, cx) => { if (!this.open.delete(key)) this.open.add(key); cx.notify(); })
        .child(icon(open ? "chevron-down" : "chevron-right", 13)).child(title))
      .when(open, (el) => el.child(content()));
  }

  phase(phase, index, now, t) {
    const { state, total, done, running, took } = phaseSummary(phase, now);
    const key = `phase-${index}`;
    const folded = this.open.has(key);
    const facts = [`${done}/${total}`, ...(running > 1 ? [`${running} en parallèle`] : []), ...(took === null ? [] : [duration(took)])].join(" · ");
    return v_flex().id(key).w_full().flex_none().rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card).overflow_hidden()
      .child(h_flex().id(`${key}-head`).h(38).px(12).gap(8).items_center().cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => { if (!this.open.delete(key)) this.open.add(key); cx.notify(); })
        .child(mark(AGENT_STATES[state], t)).child(label(phase.title ?? "Hors phase").font_medium())
        .child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(facts)).child(icon(folded ? "chevron-right" : "chevron-down", 13, t.faint)))
      .when(!folded, (el) => el.children(phase.agents.map((agent) => this.agentRow(agent, now, t))));
  }

  agentRow(agent, now, t) {
    const time = elapsed(agent, now);
    const facts = [agent.model ? modelName(agent.model, []) : null, agent.tokens === null ? null : `${tokenCount(agent.tokens)} jetons`, agent.toolCalls === null ? null : plural(agent.toolCalls, "outil")].filter(Boolean).join(" · ");
    const canOpen = agent.state !== "queued";
    const line = agent.error ?? (agent.state === "running" ? agent.lastActivity : "");
    return v_flex().id(`agent-${agent.id}`).w_full().px(12).py(8).gap(3).border_t_1().border_color(t.borderSoft)
      .when(canOpen, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Lire la conversation de cet agent").on_click((_event, cx) => this.openAgent(agent.id, cx)))
      .child(h_flex().gap(8).items_center().child(mark(AGENT_STATES[agent.state], t, 13)).child(label(agent.label))
        .child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(time === null ? AGENT_STATES[agent.state].label : duration(time))))
      .when(facts !== "", (el) => el.child(div().pl(21).truncate().text_size(TEXT.note).text_color(t.faint).child(facts)))
      .when(line !== "", (el) => el.child(div().pl(21).truncate().text_size(TEXT.note).text_color(agent.error ? t.error : withAlpha(t.foreground, 0.7)).child(line)));
  }

  transcript(t) {
    const { transcript, problem } = this.agent;
    const rows = transcript.rows();
    const facts = this.agentFacts;
    if (problem) return div().p(12).child(notice("transcript-problem", problem, "error", t));
    if (!rows) return v_flex().p(16).gap(12).child(skeletonLine(260, t)).child(skeletonLine(200, t)).child(skeletonLine(240, t));
    const now = Date.now();
    const shown = rows.slice(-this.limit);
    const hidden = rows.length - shown.length;
    const head = facts ? h_flex().flex_none().px(16).py(8).gap(8).items_center().border_b_1().border_color(t.borderSoft).text_size(TEXT.note).text_color(t.muted)
      .child(mark(AGENT_STATES[facts.state], t, 13))
      .child(label([facts.phase, facts.model ? modelName(facts.model, []) : null, elapsed(facts, now) === null ? null : duration(elapsed(facts, now)), facts.tokens === null ? null : `${tokenCount(facts.tokens)} jetons`].filter(Boolean).join(" · "))) : div();
    if (rows.length === 0) return v_flex().flex_1().min_h(0).child(head).child(emptyState("no-transcript", "message-square", "Rien encore", "Cet agent n'a rien écrit.", t));
    return v_flex().flex_1().min_h(0).child(head).child(scrollArea("workflow-transcript", v_flex().py(12)
      .when(hidden > 0, (el) => el.child(h_flex().pb(8).justify_center().child(button("older-rows", `Afficher les ${Math.min(hidden, TRANSCRIPT_ROWS)} précédents`, "ghost", t, (cx) => { this.limit += TRANSCRIPT_ROWS; cx.notify(); }, { height: 24 }))))
      .children(shown)));
  }
}

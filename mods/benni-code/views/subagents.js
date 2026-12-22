// The sub-agents of the thread: who works on what, for how long, stop one, and its own conversation, live.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { window as appWindow } from "herdr";
import { button, emptyState, iconButton, notice, scrollArea, skeletonLine } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { ago, duration, plural, ticking, tokenCount } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";
import { ThreadPanel, isPanelViewShown, panelFrame, toolbar } from "./diff-tabs.js";
import { Transcript } from "./chat-transcript.js";
import { SUBAGENT_ASKED, takeAskedSubagent } from "./subagents-open.js";
import { STATES, askedModel, elapsed, inOrder, stateSummary } from "./subagents-model.js";

const TICK_MS = 1000;
/** A thread keeps every sub-agent it ever had: the oldest ones wait for a press. */
const LISTED_FIRST = 80;
/** Rows of a conversation drawn at first, from its end. */
const ROWS_FIRST = 60;

export class SubagentsScreen extends ThreadPanel {
  constructor(engine) {
    super(engine);
    this.opened = null;
    this.stopping = new Set();
    this.listsAll = false;
    this.transcript = new Transcript();
    this.rowsShown = ROWS_FIRST;
  }

  started(cx) {
    cx.timer.every(TICK_MS, (cx) => { if (this.all.some(({ state }) => state === "running") && appWindow()?.visible !== false && isPanelViewShown("subagents")) cx.notify(); });
  }

  folderChanged() {}

  threadChanged() {
    this.shut();
    this.listsAll = false;
  }

  extraTopics() { return this.opened && this.threadId ? [this.conversationTopic] : []; }

  get conversationTopic() { return `subagent:${this.threadId}/${this.opened}`; }

  closed() { this.transcript.release(); }

  command(name, cx) { if (name === SUBAGENT_ASKED) this.openAsked(cx); }

  /** From another view. A panel just shown for the first time hears no command: it asks at its first answer. */
  openAsked(cx) {
    const id = takeAskedSubagent();
    if (id === null || id === this.opened) return;
    this.shut();
    this.open(id, cx);
  }

  updated(cx) {
    this.openAsked(cx);
    const conversation = this.opened ? this.engine.topic(this.conversationTopic) : null;
    if (conversation) this.transcript.show(conversation.items, this.folder ?? "", cx);
    for (const id of this.stopping) if (this.all.find((one) => one.id === id)?.state !== "running") this.stopping.delete(id);
  }

  get all() { return this.detail?.subagents ?? []; }

  open(id, cx) {
    this.opened = id;
    this.followTopics(cx);
    cx.notify();
  }

  shut() {
    this.opened = null;
    this.transcript.release();
    this.rowsShown = ROWS_FIRST;
  }

  back(cx) {
    this.shut();
    this.followTopics(cx);
    cx.notify();
  }

  stop(id, cx) {
    this.stopping.add(id);
    this.engine.act(cx, "thread.stopSubagent", { id: this.threadId, subagent: id });
    cx.timer.after(8000, (cx) => { this.stopping.delete(id); cx.notify(); });
    cx.notify();
  }

  /** Only the engine that runs the session can stop one: elsewhere, it is watched. */
  get canStop() { return this.detail?.summary.status.kind !== "elsewhere"; }

  render() {
    const t = tokens();
    const opened = this.all.find(({ id }) => id === this.opened) ?? null;
    return panelFrame("subagents", t, opened ? this.conversation(opened, t) : this.list(t), this.engine);
  }

  list(t) {
    if (this.threadId === null) return [emptyState("subagents-none", "bot", "Aucun thread ouvert", "Ouvre un thread pour suivre ses sous-agents.", t)];
    if (this.detail === null) return [v_flex().p(14).gap(14).children([260, 340, 220].map((width) => skeletonLine(width, t)))];
    if (this.all.length === 0) return [emptyState("subagents-empty", "bot", "Aucun sous-agent pour l'instant", "Ceux que Claude lance dans ce thread apparaîtront ici.", t)];
    const ordered = inOrder(this.all);
    const shown = this.listsAll ? ordered : ordered.slice(0, LISTED_FIRST);
    return [
      scrollArea("subagent-list", v_flex().p(6).gap(1).children(shown.map((one) => this.row(one, t)))
        .when(shown.length < ordered.length, (el) => el.child(h_flex().py(8).justify_center().child(button("subagents-more", `Afficher les ${ordered.length - shown.length} plus anciens`, "ghost", t, (cx) => { this.listsAll = true; cx.notify(); }))))),
      h_flex().h(30).px(12).flex_none().items_center().justify_between().border_t_1().border_color(t.borderSoft).text_size(TEXT.small).text_color(t.muted)
        .child(stateSummary(this.all)).child(plural(this.all.length, "sous-agent")),
    ];
  }

  avatar({ state }, t) {
    const tone = t[STATES[state].tone];
    return h_flex().size(26).flex_none().items_center().justify_center().rounded(RADIUS.md).bg(withAlpha(tone, 0.12)).child(state === "running" ? spinner(14, tone) : icon(state === "failed" ? "circle-x" : "bot", 14, tone));
  }

  facts(one) {
    return [one.name, askedModel(this.itemOf(one)), one.toolUses > 0 && plural(one.toolUses, "outil"), one.tokens > 0 && `${tokenCount(one.tokens)} jetons`].filter(Boolean).join(" · ");
  }

  itemOf({ id }) { return this.detail.items.find((item) => item.id === id) ?? null; }

  time(one, t) {
    const { word, tone } = STATES[one.state];
    const spent = elapsed(one, Date.now());
    const isRunning = one.state === "running";
    return h_flex().flex_none().gap(4).items_center().text_size(TEXT.small).text_color(t.muted)
      .when(one.state !== "done", (el) => el.child(div().text_color(t[tone]).child(this.stopping.has(one.id) ? "Arrêt…" : word)).child("·"))
      .child(isRunning ? ticking(spent) : duration(spent));
  }

  row(one, t) {
    const canStop = one.state === "running" && this.canStop;
    return h_flex().id(`subagent-${one.id}`).w_full().px(8).py(7).gap(10).flex_none().items_center().rounded(RADIUS.lg).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => this.open(one.id, cx))
      .child(this.avatar(one, t))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().w_full().gap(8).items_center().child(div().flex_1().min_w(0).truncate().text_size(TEXT.row).font_medium().child(one.description || one.name)).child(this.time(one, t)))
        .child(h_flex().w_full().gap(8).items_center().text_size(TEXT.small).text_color(t.faint).child(div().flex_1().min_w(0).truncate().child(one.state === "running" && one.lastActivity ? one.lastActivity : this.facts(one))).child(div().flex_none().child(ago(one.startedAt, Date.now())))))
      .when(canStop, (el) => el.child(iconButton(`stop-${one.id}`, "square", "Arrêter ce sous-agent", t, (cx) => this.stop(one.id, cx), { size: 26, glyph: 11, disabled: this.stopping.has(one.id) })));
  }

  conversation(one, t) {
    const isRunning = one.state === "running";
    const wrong = this.engine.topicProblem(this.conversationTopic);
    const rows = this.transcript.rows();
    const shown = rows?.slice(-this.rowsShown) ?? [];
    const hidden = (rows?.length ?? 0) - shown.length;
    return [
      toolbar("subagent-bar", t).gap(8)
        .child(iconButton("subagent-back", "arrow-left", "Tous les sous-agents", t, (cx) => this.back(cx), { size: 26, glyph: 14 }))
        .child(div().flex_1().min_w(0).truncate().font_medium().child(one.description || one.name)).child(this.time(one, t))
        .when(isRunning && this.canStop, (el) => el.child(button("subagent-stop", "Arrêter", "danger", t, (cx) => this.stop(one.id, cx), { height: 24, icon: "square", disabled: this.stopping.has(one.id) }))),
      scrollArea("subagent-conversation", v_flex().py(12).gap(2)
        .child(h_flex().flex_none().px(20).pb(4).gap(10).items_center().child(this.avatar(one, t)).child(div().min_w(0).truncate().text_size(TEXT.note).text_color(t.muted).child(this.facts(one))))
        .when(wrong !== null, (el) => el.child(div().px(20).child(notice("subagent-problem", wrong, "warning", t))))
        .when(rows === null && wrong === null, (el) => el.child(v_flex().px(20).py(10).gap(14).children([300, 240, 280].map((width) => skeletonLine(width, t)))))
        .when(rows?.length === 0, (el) => el.child(div().px(20).py(10).text_color(t.muted).child("Ce sous-agent n'a encore rien écrit.")))
        .when(hidden > 0, (el) => el.child(h_flex().py(4).justify_center().child(button("subagent-older", `Afficher les ${Math.min(hidden, ROWS_FIRST)} précédents`, "ghost", t, (cx) => { this.rowsShown += ROWS_FIRST; cx.notify(); }, { height: 24 }))))
        .children(shown)
        .when(isRunning, (el) => el.child(h_flex().px(24).py(6).gap(8).items_center().text_color(t.muted).child(spinner(13, t.info)).child(div().min_w(0).child(one.lastActivity || "Au travail"))))),
    ];
  }
}

// Another conversation beside the one shown: a side question, or any thread. It is read, answered and driven from
// here, and what it found goes back to the main message with « Ajouter au fil ».

import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle, Textarea, TextareaState } from "gpui-base";
import { setTyping } from "../client-commands.js";
import { addToComposer, openThread } from "../client-navigation.js";
import { threadTopic } from "../client-state.js";
import { button, iconButton, notice, scrollArea, skeletonLine } from "../ui/controls.js";
import { ticking } from "../ui/format.js";
import { spinner } from "../ui/icons.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { isAtEnd } from "./chat-timeline.js";
import { Transcript } from "./chat-transcript.js";
import { withoutSubmitBreak } from "./composer-model.js";
import { RequestPanel } from "./composer-requests.js";
import { closeSideTab, toolbar } from "./diff-tabs.js";
import { preference } from "./settings-preferences.js";
import { isRunning } from "./sidebar-model.js";
import { answerForMain } from "./side-thread-model.js";

const ROWS_FIRST = 60;
/** What was being written, by thread: it outlives the tab, not the window. */
const written = new Map();

export class SideThread {
  constructor(engine, { id, thread }) {
    this.engine = engine;
    this.tab = id;
    this.thread = thread;
    this.transcript = new Transcript();
    this.requests = new RequestPanel(engine);
    this.scroll = ScrollHandle.new();
    this.rowsShown = ROWS_FIRST;
    this.previous = written.get(thread) ?? "";
    this.field = TextareaState.new({ value: this.previous, placeholder: "Écrire ici, à part du fil", rows: 2 });
    this.field.set_auto_grow(2, 8);
    this.field.on("change", (_event, cx) => {
      const wasEmpty = this.previous.trim() === "";
      this.beforeLast = this.previous;
      this.previous = this.field.value();
      written.set(thread, this.previous);
      if (wasEmpty !== (this.previous.trim() === "")) cx.notify();
    });
    this.field.on("submit", (event, cx) => {
      if (event?.shift || preference("sendKey") === "newline") return;
      this.send(withoutSubmitBreak(this.beforeLast ?? "", this.field.value()), cx);
    });
    this.field.on("focus", () => setTyping(true));
    this.field.on("blur", () => setTyping(false));
  }

  topics() { return [threadTopic(this.thread)]; }
  get detail() { return this.engine.thread(this.thread); }
  get isLive() { return Boolean(this.detail) && isRunning(this.detail.summary.status); }

  updated(cx) {
    const { detail } = this;
    if (!detail) return;
    const wasAtEnd = isAtEnd({ offset: this.scroll.offset().y, viewport: this.scroll.viewport_size().height, content: this.scroll.content_size().height });
    this.transcript.show(detail.items, detail.summary.folder, cx);
    this.requests.follow(detail.requests);
    if (wasAtEnd) this.scroll.scroll_to_item(this.rowsShown + 4);
    if (detail.summary.unread) this.engine.act(cx, "thread.mark", { id: this.thread, read: true });
  }

  release() {
    this.transcript.release();
    setTyping(false);
  }

  send(text, cx) {
    if (text.trim() === "" || this.isSending) return;
    this.isSending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc("thread.send", { id: this.thread, text: text.trim(), ...(this.isLive && preference("whenBusy") === "steer" ? { steer: true } : {}) });
        this.write("");
        this.problem = null;
      } catch (error) {
        this.write(text);
        this.problem = `Le message n'est pas parti : ${error.message}`;
      }
      this.isSending = false;
      cx.notify();
    });
  }

  write(text) {
    this.field.set_value(text);
    this.previous = text;
    written.set(this.thread, text);
  }

  takeOver() {
    closeSideTab(this.tab);
    openThread(this.thread);
  }

  render(t) {
    const { detail } = this;
    const wrong = this.engine.topicProblem(threadTopic(this.thread));
    if (wrong !== null) return div().p(12).child(notice("side-thread-gone", wrong, "warning", t));
    if (!detail) return v_flex().p(16).gap(14).children([240, 320, 200, 280].map((width) => skeletonLine(width, t)));
    return v_flex().size_full().min_h(0).child(this.bar(detail, t)).child(this.conversation(detail, t)).child(this.dock(detail, t));
  }

  bar({ summary, items }, t) {
    const answer = answerForMain(summary.title, items);
    return toolbar("side-thread-bar", t).gap(6)
      .child(div().flex_1().min_w(0).truncate().font_medium().child(summary.title))
      .when(this.isLive, (el) => el.child(button("side-thread-stop", "Arrêter", "danger", t, (cx) => this.engine.act(cx, "thread.interrupt", { id: this.thread }), { height: 24, icon: "square" })))
      .child(button("side-thread-add", "Ajouter au fil", "outline", t, () => addToComposer(answer), { height: 24, icon: "reply", disabled: answer === null, hint: "Cite la dernière réponse dans le message du fil. Rien ne part tout seul." }))
      .child(iconButton("side-thread-main", "maximize-2", "Ouvrir à la place du fil", t, () => this.takeOver(), { size: 26, glyph: 13 }));
  }

  conversation({ summary, hasOlder }, t) {
    const rows = this.transcript.rows();
    const shown = rows?.slice(-this.rowsShown) ?? [];
    const canShowMore = (rows?.length ?? 0) > shown.length;
    const more = (cx) => {
      this.rowsShown += ROWS_FIRST;
      if (!canShowMore) this.engine.act(cx, "thread.older", { id: this.thread });
      cx.notify();
    };
    return scrollArea("side-thread-rows", v_flex().py(12).gap(2)
      .child(canShowMore || hasOlder ? h_flex().py(4).flex_none().justify_center().child(button("side-thread-older", "Afficher les messages précédents", "ghost", t, more, { height: 24, icon: "chevron-up" })) : div().h(1).flex_none())
      .children(shown)
      .when(rows?.length === 0, (el) => el.child(div().px(20).py(10).text_color(t.muted).child("Rien n'a encore été dit ici.")))
      .child(this.isLive ? h_flex().flex_none().px(24).py(6).gap(8).items_center().text_color(t.muted).child(spinner(13, t.info)).child(`Au travail depuis ${ticking(Date.now() - Date.parse(summary.status.since))}`) : div().h(1).flex_none()), { handle: this.scroll });
  }

  dock({ summary, requests, subagents, queue }, t) {
    const isElsewhere = summary.status.kind === "elsewhere";
    const isEmpty = this.field.value().trim() === "";
    return v_flex().w_full().flex_none().px(12).pb(12).pt(4).gap(8)
      .when(Boolean(this.problem), (el) => el.child(notice("side-thread-problem", this.problem ?? "", "error", t)))
      .when(isElsewhere, (el) => el.child(notice("side-thread-elsewhere", "Cette session tourne dans un autre programme : tu la vois en direct, mais tu lui réponds là-bas.", "info", t)))
      .when(queue.length > 0, (el) => el.child(div().px(4).text_size(TEXT.note).text_color(t.muted).child(queue.length > 1 ? `${queue.length} messages attendent la fin du tour` : "Un message attend la fin du tour")))
      .when(requests.length > 0 && this.requests.request !== null, (el) => el.child(this.requests.render(this.thread, subagents, t)))
      .when(!isElsewhere && !summary.archivedAt, (el) => el.child(v_flex().w_full().px(12).pt(8).pb(8).gap(6).rounded(RADIUS.card).border_1().border_color(t.input).bg(t.card).text_size(TEXT.body)
        .child(Textarea.new(this.field))
        .child(h_flex().justify_end().child(button("side-thread-send", this.isSending ? "Envoi…" : this.isLive ? "Mettre en file" : "Envoyer", "primary", t, (cx) => this.send(this.field.value(), cx), { height: 24, icon: "arrow-up", disabled: isEmpty || Boolean(this.isSending) })))));
  }
}

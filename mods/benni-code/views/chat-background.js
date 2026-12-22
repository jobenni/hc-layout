// What a thread left running behind its turns: shells and monitors, with what they wrote and a way to stop them. The
// conversation shows those that run; the details card lists them all.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { iconButton } from "../ui/controls.js";
import { duration, ticking } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { codeBlock } from "../ui/markdown.js";
import { RADIUS, TEXT } from "../ui/tokens.js";

const READ_EVERY_MS = 2000;
const LOOKS = {
  done: { icon: "circle-check", tone: "success", word: "Fini" },
  failed: { icon: "circle-x", tone: "error", word: "En échec" },
  stopped: { icon: "circle-stop", tone: "muted", word: "Arrêté" },
};
const KIND_WORDS = { shell: "Commande de fond", monitor: "Surveillance" };

export const runningWork = (detail) => (detail.background ?? []).filter(({ state }) => state === "running");

export class BackgroundWork {
  constructor(engine) {
    this.engine = engine;
    /** Work id → what it wrote, for those unfolded; undefined text until read. */
    this.outputs = new Map();
    this.readAt = 0;
  }

  forget() { this.outputs.clear(); }

  toggle(thread, work, cx) {
    if (this.outputs.delete(work.id)) return cx.notify();
    this.outputs.set(work.id, null);
    this.read(thread, work.id, cx);
    cx.notify();
  }

  read(thread, work, cx) {
    cx.spawn(async (cx) => {
      const output = await this.engine.rpc("thread.background.output", { id: thread, work }).catch((error) => ({ text: error.message, leftOut: 0 }));
      if (!this.outputs.has(work)) return;
      this.outputs.set(work, output);
      cx.notify();
    });
  }

  /** Reads again what is unfolded and still runs; call it on a tick. */
  refresh(detail, now, cx) {
    if (this.outputs.size === 0 || now - this.readAt < READ_EVERY_MS) return;
    this.readAt = now;
    for (const { id } of runningWork(detail)) if (this.outputs.has(id)) this.read(detail.summary.id, id, cx);
  }

  /** One line, and what it wrote once unfolded. */
  line(thread, work, now, t) {
    const isRunning = work.state === "running";
    const look = LOOKS[work.state];
    const output = this.outputs.get(work.id);
    return v_flex().id(`background-${work.id}`).w_full().gap(4)
      .child(h_flex().id(`background-line-${work.id}`).min_h(28).px(8).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.row).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(`${KIND_WORDS[work.kind]} : ${work.command}`)
        .on_click((_event, cx) => { cx.stop_propagation(); this.toggle(thread, work, cx); })
        .child(isRunning ? spinner(14, t.info) : icon(look.icon, 14, t[look.tone]))
        .child(div().flex_1().min_w(0).truncate().child(work.title || work.command))
        .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(isRunning ? ticking(now - Date.parse(work.startedAt)) : `${look.word} · ${duration(Date.parse(work.endedAt ?? work.startedAt) - Date.parse(work.startedAt))}`))
        .when(isRunning, (el) => el.child(iconButton(`background-stop-${work.id}`, "square", "Arrêter", t, (cx) => this.engine.act(cx, "thread.background.stop", { id: thread, work: work.id }), { size: 22, glyph: 11 })))
        .child(icon(this.outputs.has(work.id) ? "chevron-down" : "chevron-right", 13, t.faint)))
      .when(this.outputs.has(work.id), (el) => el.child(codeBlock(`background-output-${work.id}`, output ? `${output.leftOut > 0 ? "…\n" : ""}${output.text || "Rien d'écrit pour l'instant"}` : "Lecture…", t, { title: work.command, tallest: 220, tint: t.muted })));
  }

  /** Above the end of the conversation: what still runs. */
  render(detail, now, t) {
    const running = runningWork(detail);
    return v_flex().id("background-work").w_full().my(4).p(6).gap(2).rounded(RADIUS.card).border_1().border_color(t.border).bg(t.card)
      .child(h_flex().h(24).px(8).items_center().text_size(TEXT.small).font_medium().text_color(t.muted).child(`En ce moment en arrière-plan : ${running.length}`))
      .children(running.map((work) => this.line(detail.summary.id, work, now, t)));
  }
}

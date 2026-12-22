// The search bar of a conversation: what it finds is painted in the messages, and the arrows go from one to the next.

import { div } from "gpui-kit";
import { h_flex, Input, InputState } from "gpui-base";
import { setTyping } from "../client-commands.js";
import { iconButton } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { DETAILS_WIDTH, RADIUS, TEXT } from "../ui/tokens.js";
import { currentMatch, findMatches, stepMatch } from "./chat-find-model.js";

const FIND_CONTEXT = "BenniFind";
let keysAreBound = false;

export class FindBar {
  /** `host`: rows() of the conversation, show(key, cx) brings a row into view, painted(cx) after the matches changed. */
  constructor(host) {
    this.host = host;
    this.isOpen = false;
    this.matches = [];
    this.index = -1;
  }

  init(cx) {
    if (!keysAreBound) {
      keysAreBound = true;
      cx.bind_keys([{ keystroke: "escape", action: "benni_find_close", context: `${FIND_CONTEXT} > Input` }, { keystroke: "shift-enter", action: "benni_find_previous", context: `${FIND_CONTEXT} > Input` }]);
    }
    this.field = InputState.new({ placeholder: "Chercher dans ce thread" });
    this.field.on("change", (_event, cx) => { this.matches = []; this.search(cx); this.reveal(cx); });
    this.field.on("submit", (event, cx) => this.step(event?.shift ? 1 : -1, cx));
    this.field.on("focus", () => setTyping(true));
    this.field.on("blur", () => setTyping(false));
  }

  open(cx) {
    this.isOpen = true;
    this.search(cx);
    this.reveal(cx);
    this.field.set_selected_range({ start: 0, end: this.field.value().length });
    cx.timer.after(30, () => this.field.focus());
  }

  close(cx) {
    this.isOpen = false;
    this.search(cx);
  }

  /** Again, after the conversation or the words changed. */
  search(cx) {
    const before = this.matches[this.index] ?? null;
    this.matches = this.isOpen ? findMatches(this.host.rows(), this.field.value()) : [];
    this.index = currentMatch(this.matches, before);
    this.host.painted(cx);
    cx.notify();
  }

  /** Upwards first: the newest messages are the ones on screen. */
  step(direction, cx) {
    this.index = stepMatch(this.index, this.matches.length, direction);
    this.host.painted(cx);
    this.reveal(cx);
    cx.notify();
  }

  reveal(cx) {
    const match = this.matches[this.index];
    if (match) this.host.show(match.key, cx);
  }

  /** Row key → its matches, as ui/markdown.js paints them. */
  marks() {
    const byRow = new Map();
    this.matches.forEach(({ key, start, end }, index) => byRow.set(key, [...(byRow.get(key) ?? []), { start, end, current: index === this.index }]));
    return byRow;
  }

  render(t) {
    const words = this.field.value().trim();
    const none = words !== "" && this.matches.length === 0;
    return h_flex().id("find-bar").h(40).w(DETAILS_WIDTH + 60).pl(12).pr(6).gap(4).items_center().rounded(RADIUS.xl).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg().text_size(TEXT.row)
      .key_context(FIND_CONTEXT).on_action("benni_find_close", (_event, cx) => this.close(cx)).on_action("benni_find_previous", (_event, cx) => this.step(1, cx))
      .child(icon("search", 14, t.muted))
      .child(div().flex_1().min_w(0).child(Input.new(this.field)))
      .child(div().flex_none().text_size(TEXT.note).text_color(none ? t.error : t.muted).child(words === "" ? "" : none ? "Rien" : `${this.index + 1}/${this.matches.length}`))
      .child(iconButton("find-previous", "chevron-up", "Plus haut (Entrée)", t, (cx) => this.step(-1, cx), { size: 24, disabled: this.matches.length === 0 }))
      .child(iconButton("find-next", "chevron-down", "Plus bas (Maj+Entrée)", t, (cx) => this.step(1, cx), { size: 24, disabled: this.matches.length === 0 }))
      .child(iconButton("find-close", "x", "Fermer (Échap)", t, (cx) => this.close(cx), { size: 24 }));
  }
}

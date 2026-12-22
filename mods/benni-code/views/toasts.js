// The notifications of this layout (its root "toast"). Herdr opens one copy of the mod per notification, over the
// composer: that copy hands its words to the stack below and leaves. The stack is one window under the header.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, run, window as appWindow } from "herdr";
import { randomUUID } from "crypto";
import { openThread, shownThread } from "../client-navigation.js";
import { latestShell } from "../client.js";
import { iconButton } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT, tokens, zoomOf } from "../ui/tokens.js";
import { SIDEBAR, THREADS, layoutNode, isShownNode, shownPage } from "./chat-panels.js";
import { chatRoomFallback, stillShown, threadOfToast, toastPlace, withToast } from "./toasts-model.js";

const LOOKS = { info: { icon: "info", tone: "info" }, success: { icon: "circle-check", tone: "success" }, warning: { icon: "triangle-alert", tone: "warning" }, error: { icon: "circle-alert", tone: "error" } };
const BODY_MAX = 280;
const HEARD = "toasts-changed";

/** Shared by every copy of the mod: what shows, the window that shows it, and the room the conversation leaves. */
const shown = { stack: [], overlay: null, chat: chatRoomFallback, card: 0 };

/** The conversation says how wide it is, and what the details card takes of it. */
export function noteChatRoom(chat, card) {
  Object.assign(shown, { chat, card });
}

const isOnScreen = (thread) => thread !== null && appWindow()?.active === true && shownPage() === THREADS && shownThread() === thread;

function openStack() {
  const sidebar = isShownNode(SIDEBAR) ? layoutNode(SIDEBAR)?.size?.px ?? 0 : 0;
  const { x, y, width } = toastPlace({ sidebar, chat: shown.chat, card: shown.card });
  const zoom = zoomOf();
  shown.overlay = openOverlay({ mod: "benni-code", props: { role: "toasts" }, kind: "window", frame: "none", width, at: { x: x * zoom, y: y * zoom } });
}

/** One notification, as notify() gave it. Nothing shows for the thread the person is looking at. */
export function showToast(given) {
  if (isOnScreen(threadOfToast(given.action, latestShell()?.threads ?? []))) return;
  shown.stack = withToast(shown.stack, { ...given, id: randomUUID() }, Date.now());
  if (shown.overlay === null) openStack();
  else run(`benni-code.${HEARD}`);
}

/** The copy Herdr opened for one notification: it hands it over and goes. */
export class ToastRelay {
  constructor(_engine, given) { this.given = given; }

  init(cx) {
    const { overlay, ...given } = this.given;
    cx.timer.after(0, () => { showToast(given); closeOverlay(overlay); });
  }

  render() { return div(); }
}

/** The stack itself, newest on top. It closes with its last notification. */
export class ToastStack {
  init(cx) { this.wait(cx); }

  command(name, cx) { if (name === HEARD) this.wait(cx); }

  closed() { shown.overlay = null; shown.stack = []; }

  /** Until the next one ends; the pointer over the stack holds them all. */
  wait(cx) {
    const now = Date.now();
    if (!this.isHeld) shown.stack = stillShown(shown.stack, now);
    if (shown.stack.length === 0) return this.leave();
    cx.notify();
    const round = this.round = (this.round ?? 0) + 1;
    if (this.isHeld) return;
    cx.timer.after(Math.min(...shown.stack.map(({ until }) => until)) - now + 20, (cx) => { if (this.round === round) this.wait(cx); });
  }

  leave() {
    const { overlay } = shown;
    shown.overlay = null;
    if (overlay !== null) closeOverlay(overlay);
  }

  drop(id, cx) {
    shown.stack = shown.stack.filter((toast) => toast.id !== id);
    this.wait(cx);
  }

  follow(toast, cx) {
    const thread = threadOfToast(toast.action, latestShell()?.threads ?? []);
    if (thread) openThread(thread);
    else run(toast.action.name, toast.action.args ?? {});
    this.drop(toast.id, cx);
  }

  hold(isHeld, cx) {
    this.isHeld = isHeld;
    const soon = Date.now() + 1500;
    if (!isHeld) shown.stack = shown.stack.map((toast) => ({ ...toast, until: Math.max(toast.until, soon) }));
    this.wait(cx);
  }

  render() {
    const t = tokens();
    return v_flex().id("toasts").w_full().gap(8).on_hover((over, cx) => this.hold(over, cx)).children(shown.stack.map((toast) => this.toast(toast, t)));
  }

  toast(toast, t) {
    const look = LOOKS[toast.level];
    const canFollow = toast.action !== null;
    return h_flex().id(`toast-${toast.id}`).w_full().min_w(0).pl(12).pr(6).py(9).gap(10).items_start().rounded(RADIUS.xl).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg()
      .when(canFollow, (el) => el.cursor_pointer().hover((s) => s.bg(t.message)).on_click((_event, cx) => this.follow(toast, cx)))
      .child(div().pt(2).child(icon(look.icon, 15, t[look.tone])))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().w_full().truncate().text_size(TEXT.row).font_medium().text_color(t.foreground).child(toast.title.split("\n", 1)[0]))
        .when(toast.body !== "", (el) => el.child(div().w_full().whitespace_normal().text_size(TEXT.note).text_color(t.muted).child(toast.body.length > BODY_MAX ? `${toast.body.slice(0, BODY_MAX)}…` : toast.body))))
      .child(iconButton(`toast-close-${toast.id}`, "x", "Fermer", t, (cx) => this.drop(toast.id, cx), { size: 22, glyph: 12 }));
  }
}

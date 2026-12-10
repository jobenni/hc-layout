// The Cockpit's recording strips (design §12.3 to §12.6), under the panel's header and never
// scrolled away: one per recording chain (recording-view.js chainStrip), the recording first, at
// most two then « +1 fiche en cours »; and a line per folder a crash left behind. Each button
// leaves a "record-…" request for the worker; the review window opens from here too.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Popup } from "gpui-base";
import { chainStrip, stripOrder } from "./recording-view.js";
import { sendRecordingRequest, openFicheWindow } from "./recording-open.js";
import { ICONS, iconButton, stepButton, notice, popupSurface, popupRow } from "./ui.js";

const RECORDING_PULSE = { from: 1, to: 0.35, period: 1200 };
const ABANDON_CONFIRM_MS = 4000;
const MENU_REOPEN_GUARD_MS = 300;
// A pressed button stays busy until its chain changes state, at most this long.
const BUSY_AT_MOST_MS = 60000;
const LINE_INDENT = 22; // under a checklist line's text: the 16 px mark column plus the 6 px gap

const REQUESTS = { stop: "record-stop", abandon: "record-abandon", transcribe: "record-transcribe", retry: "record-retry", "mark-sent": "record-mark-sent" };
const BUSY_LABELS = { stop: "Arrêt…", transcribe: "Transcription…", retry: "Envoi…", abandon: "Abandon…", "mark-sent": "Suppression…" };
const MENU_LABELS = { abandon: "Abandonner", review: "Relire", "mark-sent": "Marquer comme envoyée" };

export class RecordingStrips {
  constructor() {
    this.opened = false; // the folded chains are drawn
    this.armed = null; // chain id whose « Confirmer l'abandon » shows
    this.busy = new Map(); // chain id -> { action, state, at }
    this.menu = null; // chain id whose « … » menu is open
    this.menuClosedAt = { id: null, at: 0 };
  }

  act(chain, action, cx) {
    if (action === "review") {
      openFicheWindow(chain.id);
      return;
    }
    if (action === "abandon" && this.armed !== chain.id) {
      this.armed = chain.id;
      cx.timer.after(ABANDON_CONFIRM_MS, (cx) => {
        if (this.armed === chain.id) { this.armed = null; cx.notify(); }
      });
      cx.notify();
      return;
    }
    if (action === "abandon") this.armed = null;
    this.busy.set(chain.id, { action, state: chain.state, at: Date.now() });
    sendRecordingRequest(REQUESTS[action], { chainId: chain.id });
    cx.notify();
  }

  busyLabel(chain, action, now) {
    const busy = this.busy.get(chain.id);
    if (!busy) return null;
    if (busy.state !== chain.state || now - busy.at > BUSY_AT_MOST_MS) {
      this.busy.delete(chain.id);
      return null;
    }
    return busy.action === action ? BUSY_LABELS[action] : null;
  }

  button(chain, action, now, t) {
    const busy = this.busyLabel(chain, action, now);
    const id = `recording-${action}-${chain.id}`;
    const press = (cx) => this.act(chain, action, cx);
    if (action === "stop") {
      const label = h_flex().gap(5).items_center().child(div().size(8).rounded(2).bg(t.blocked)).child("Arrêter");
      return stepButton(id, label, t.blocked, press, { busy, tooltip: "Arrêter l'enregistrement" });
    }
    if (action === "abandon") {
      const armed = this.armed === chain.id;
      return stepButton(id, armed ? "Confirmer l'abandon" : "Abandonner", armed ? t.ansi1 : t.muted, press, { busy });
    }
    if (action === "transcribe") return stepButton(id, "Transcrire ce qui a été capté", t.accent, press, { busy });
    if (action === "retry") return stepButton(id, "Réessayer", t.accent, press, { busy });
    return stepButton(id, "Relire", t.accent, press);
  }

  buttons(strip, chain, now, t) {
    const pressed = strip.buttons.map((action) => this.button(chain, action, now, t));
    // An abandon asked from the menu waits here for its confirmation.
    if (this.armed === chain.id && !strip.buttons.includes("abandon")) pressed.unshift(this.button(chain, "abandon", now, t));
    return pressed.length ? h_flex().gap(6).justify_end().children(pressed) : null;
  }

  toggleMenu(id, cx) {
    const justClosed = this.menuClosedAt.id === id && Date.now() - this.menuClosedAt.at < MENU_REOPEN_GUARD_MS;
    this.menu = this.menu === id || justClosed ? null : id;
    cx.notify();
  }

  menuList(strip, chain, t) {
    return popupSurface(`recording-menu-${chain.id}`, t).w(230)
      .on_mouse_down_out((_e, cx) => {
        this.menu = null;
        this.menuClosedAt = { id: chain.id, at: Date.now() };
        cx.notify();
      })
      .children(strip.menu.map((action) => popupRow(`recording-menu-${chain.id}-${action}`, t, {
        onPress: (cx) => { this.menu = null; this.act(chain, action, cx); },
      }).child(div().flex_1().min_w(0).truncate().text_color(action === "abandon" ? t.ansi1 : t.foreground)
        .child(action === "abandon" && chain.state === "recording" ? "Abandonner l'enregistrement" : MENU_LABELS[action]))));
  }

  menuButton(strip, chain, t) {
    if (strip.menu.length === 0) return null;
    const trigger = iconButton(`recording-menu-button-${chain.id}`, ICONS.ellipsis, "Plus", t, (cx) => this.toggleMenu(chain.id, cx));
    return Popup.new(`recording-menu-popup-${chain.id}`, trigger).anchor("top_right")
      .when(this.menu === chain.id, (el) => el.content(this.menuList(strip, chain, t)));
  }

  frame(id, tint, t) {
    const base = v_flex().id(id).flex_none().mx(8).mt(8).px(12).py(8).gap(4).rounded(8).border_1();
    return tint ? base.bg(tint + "10").border_color(tint + "55") : base.bg(t.surface).border_color(t.border);
  }

  // Recording: red, its dot pulsing, one click to stop (§12.3).
  recordingStrip(strip, chain, now, t) {
    return this.frame(`recording-strip-${chain.id}`, t.blocked, t)
      .child(h_flex().h(22).gap(6).items_center()
        .child(div().size(8).flex_none().rounded_full().bg(t.blocked).loop("opacity", RECORDING_PULSE))
        .child(div().flex_none().text_size(12).font_semibold().text_color(t.blocked).child("Enregistrement"))
        .child(div().flex_none().text_size(12).text_color(t.dim).child("·"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(strip.title))
        .children([this.menuButton(strip, chain, t)].filter(Boolean)))
      .child(div().truncate().pl(14).text_size(11).text_color(t.dim).child(strip.detail))
      .children([this.buttons(strip, chain, now, t)].filter(Boolean));
  }

  // The capture stopped on its own (§12.3): what was caught is kept until Johan chooses.
  interruptedStrip(strip, chain, now, t) {
    return div().flex_none().mx(8).mt(8).child(notice(`recording-strip-${chain.id}`, t.ansi1)
      .child(div().truncate().text_size(12).font_medium().text_color(t.foreground).child(strip.title))
      .child(div().whitespace_normal().child(strip.notice))
      .children([this.buttons(strip, chain, now, t)].filter(Boolean)));
  }

  checklistLine(line, t) {
    const mark = line.mark === "done" ? div().text_color(t.done ?? t.muted).child("✓")
      : line.mark === "running" ? svg(ICONS.spinner).size(12).text_color(t.working).spin(900)
      : line.mark === "failed" ? div().text_color(t.ansi1).child("✗")
      : div().text_color(t.dim).child("○");
    const color = line.mark === "pending" ? t.muted : line.mark === "failed" ? t.ansi1 : t.foreground;
    return v_flex().gap(2)
      .child(h_flex().h(20).gap(6).items_center().text_size(11.5)
        .child(h_flex().w(16).flex_none().justify_center().child(mark))
        .child(div().flex_1().min_w(0).truncate().text_color(color).child(line.text)))
      .when(Boolean(line.error), (el) => el.child(div().pl(LINE_INDENT).text_size(11).text_color(t.ansi1).whitespace_normal().child(line.error)));
  }

  // After the recording: the steps as a checklist, neutral (§12.4).
  checklistStrip(strip, chain, now, t) {
    return this.frame(`recording-strip-${chain.id}`, null, t)
      .child(h_flex().h(22).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(12).font_medium().text_color(t.foreground).child(strip.title))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(strip.time))
        .children([this.menuButton(strip, chain, t)].filter(Boolean)))
      .children(strip.lines.map((line) => this.checklistLine(line, t)))
      .when(Boolean(strip.note), (el) => el.child(div().text_size(10.5).text_color(t.dim).whitespace_normal().child(strip.note)))
      .children([this.buttons(strip, chain, now, t)].filter(Boolean));
  }

  // Ready, being sent, not sent: one line with the meeting and the next gesture (§12.5, §12.6).
  ficheStrip(strip, chain, now, t) {
    const failed = strip.kind === "failed";
    const mark = failed
      ? div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!")
      : strip.kind === "sending" ? svg(ICONS.spinner).size(12).flex_none().text_color(t.muted).spin(900)
      : div().size(7).flex_none().rounded_full().bg(t.accent);
    const reviewable = strip.kind !== "sending";
    const actions = this.buttons(strip, chain, now, t);
    return this.frame(`recording-strip-${chain.id}`, failed ? t.blocked : null, t)
      .child(h_flex().id(`recording-strip-line-${chain.id}`).min_h(22).gap(6).items_center()
        .when(reviewable, (el) => el.cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); openFicheWindow(chain.id); }))
        .child(h_flex().w(16).flex_none().justify_center().child(mark))
        .child(div().flex_none().text_size(12).font_medium().text_color(failed ? t.blocked : t.foreground).child(strip.text))
        .child(div().flex_none().text_size(12).text_color(t.dim).child("·"))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(strip.title))
        .children([actions, this.menuButton(strip, chain, t)].filter(Boolean)))
      .when(failed && Boolean(strip.error), (el) => el.child(div().pl(LINE_INDENT).truncate().text_size(11).text_color(t.muted).child(strip.error)));
  }

  strip(chain, now, t) {
    const strip = chainStrip(chain, now);
    if (!strip) return null;
    if (strip.kind === "recording") return this.recordingStrip(strip, chain, now, t);
    if (strip.kind === "interrupted") return this.interruptedStrip(strip, chain, now, t);
    if (strip.kind === "checklist") return this.checklistStrip(strip, chain, now, t);
    return this.ficheStrip(strip, chain, now, t);
  }

  foldLine(text, t) {
    return h_flex().id("recording-fold").h(24).flex_none().mx(8).mt(4).px(12).items_center().rounded(7)
      .cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .on_click((_e, cx) => { this.opened = true; cx.notify(); })
      .child(div().text_size(11).text_color(t.dim).child(text));
  }

  // A folder no chain owns: a crash or a restart left it; its files go only on Supprimer.
  leftoverLine(leftover, t) {
    return h_flex().id(`recording-leftover-${leftover.id}`).flex_none().mx(8).mt(8).px(12).py(6).gap(8).items_center().rounded(8)
      .border_1().border_color(t.border).bg(t.surface)
      .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).whitespace_normal()
        .child(`Fichiers laissés par un enregistrement interrompu : ${leftover.files.join(", ") || "dossier vide"}`))
      .child(stepButton(`recording-leftover-delete-${leftover.id}`, "Supprimer", t.ansi1, () => sendRecordingRequest("record-forget-leftover", { chainId: leftover.id })));
  }

  /** The strips, or null when no chain and no leftover exist. `opened` forces every chain to show (the check). */
  render({ chains, leftovers, now, opened = false }, t) {
    if (chains.length === 0) this.opened = false;
    if (chains.length === 0 && leftovers.length === 0) return null;
    const byId = new Map(chains.map((chain) => [chain.id, chain]));
    const order = stripOrder(chains, { opened: opened || this.opened });
    return v_flex().flex_none()
      .children(order.shown.map((id) => this.strip(byId.get(id), now, t)).filter(Boolean))
      .when(Boolean(order.foldText), (el) => el.child(this.foldLine(order.foldText, t)))
      .children(leftovers.map((leftover) => this.leftoverLine(leftover, t)))
      .child(div().h(4).flex_none());
  }
}

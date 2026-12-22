// The Cockpit's Délégations section (design §13), between Tâches and Disques, shown only while a
// delegation is queued or running or ended in the last 24 h: a 26 px row each, and a click opens
// its card (who asked, the branch, the end of the output, « Annuler »). « Annuler » leaves a
// "deleg-cancel" request for the worker, which does what the agent's `deleg cancel` does.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, setShared, run, checking } from "herdr";
import { ICONS, sectionTitle, statusMark, statusColumn, stepButton } from "./ui.js";
import { fromLine } from "./delegations-view.js";
import { addRequest } from "./task-operations.js";
import { randomUuid } from "./launch-plan.js";
import { REQUESTS_KEY } from "./launcher.js";

const ROW_HEIGHT = 26;
const ROWS_SHOWN = 3;
// With a card open the section grows to show it (the output box alone is up to 200 px).
const OPEN_CARD_MAX = 320;
const DETAIL_INDENT = 34;
const CANCEL_CONFIRM_MS = 4000;
// A pressed « Annuler » stays busy until its delegation ends, at most this long.
const BUSY_AT_MOST_MS = 30000;

function mark(kind, t) {
  if (kind === "queued") return statusMark("idle", t);
  if (kind === "running") return statusMark("working", t);
  if (kind === "offline") return div().size(8).flex_none().rounded(4).border(1.5).border_dashed().border_color(t.dim);
  const glyph = { done: ["✓", t.done ?? t.muted], failed: ["✗", t.ansi1], cancelled: ["⊘", t.dim] }[kind] ?? ["·", t.dim];
  return div().flex_none().text_size(11).font_bold().text_color(glyph[1]).child(glyph[0]);
}

export class DelegationsSection {
  constructor() {
    this.open = new Set(); // row keys whose card is open
    this.armed = null; // row key whose « Confirmer l'annulation » shows
    this.cancelling = new Map(); // row key -> when « Annuler » was confirmed
  }

  toggle(row, cx) {
    if (this.open.has(row.key)) this.open.delete(row.key);
    else this.open.add(row.key);
    cx.notify();
  }

  cancel(row, cx) {
    if (this.armed !== row.key) {
      this.armed = row.key;
      cx.timer.after(CANCEL_CONFIRM_MS, (cx) => {
        if (this.armed === row.key) { this.armed = null; cx.notify(); }
      });
      cx.notify();
      return;
    }
    this.armed = null;
    this.cancelling.set(row.key, Date.now());
    if (!checking()) {
      const request = { id: randomUuid(), kind: "deleg-cancel", requester: row.requester, delegationId: row.id };
      setShared(REQUESTS_KEY, addRequest(shared(REQUESTS_KEY), request, Date.now()));
      run("benni-cockpit.deleg-now");
    }
    cx.notify();
  }

  cancelButton(row, now, t) {
    const pressedAt = this.cancelling.get(row.key);
    if (pressedAt !== undefined && (!row.cancellable || now - pressedAt > BUSY_AT_MOST_MS)) this.cancelling.delete(row.key);
    const busy = this.cancelling.has(row.key) ? "Annulation…" : null;
    const armed = this.armed === row.key;
    return stepButton(`delegation-cancel-${row.key}`, armed ? "Confirmer l'annulation" : "Annuler", t.ansi1, (cx) => this.cancel(row, cx), { busy });
  }

  line(row, t) {
    const muted = row.mark === "cancelled";
    return h_flex().id(`delegation-row-${row.key}`).h(ROW_HEIGHT).flex_none().px(10).gap(8).items_center().rounded(7)
      .cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
      .on_click((_e, cx) => this.toggle(row, cx))
      .child(statusColumn(mark(row.mark, t)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(muted ? t.dim : t.foreground).child(row.command))
      .when(Boolean(row.code), (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(row.code)))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(row.target))
      .child(div().min_w(28).flex_none().text_right().text_size(11).text_color(t.dim).child(row.right));
  }

  // The open card (§7.5 look): who asked (a click goes to that agent), the branch, the output.
  card(row, { now, describe, focusAgent }, t) {
    const from = describe(row);
    const detail = v_flex().pl(DETAIL_INDENT).pr(10).pb(10).gap(8)
      .child(div().id(`delegation-from-${row.key}`).truncate().text_size(11.5).text_color(from.pane ? t.accent : t.muted)
        .when(Boolean(from.pane), (el) => el.cursor_pointer().on_click((_e, cx) => { cx.stop_propagation(); focusAgent(from.pane); }))
        .child(fromLine({ ...from, address: row.fromAddress })))
      .when(Boolean(row.branch), (el) => el.child(h_flex().gap(5).items_center().text_size(11.5).text_color(t.muted)
        .child(svg(ICONS.gitBranch).size(11).flex_none())
        .child(div().flex_1().min_w(0).truncate().child(row.branch))))
      .when(Boolean(row.tail), (el) => el.child(div().id(`delegation-output-${row.key}`).max_h(200).overflow_y_scroll()
        .rounded(6).bg(t.background).p(8).text_size(11).text_color(t.muted).whitespace_normal().child(row.tail)))
      .when(row.cancellable, (el) => el.child(h_flex().child(this.cancelButton(row, now, t))));
    return v_flex().id(`delegation-card-${row.key}`).flex_none().rounded(8).border_1().border_color(t.border).bg(t.surface)
      .child(this.line(row, t))
      .child(detail);
  }

  /**
   * view: delegationsView's { countText, rows }. describe(row): { title, taskId, pane } of the agent
   * that asked; focusAgent(pane) goes to it.
   */
  render(view, { now, describe, focusAgent }, t) {
    const rows = view.rows.map((row) => (this.open.has(row.key) ? this.card(row, { now, describe, focusAgent }, t) : this.line(row, t)));
    const cap = this.open.size > 0 && view.rows.some((row) => this.open.has(row.key)) ? OPEN_CARD_MAX : ROWS_SHOWN * ROW_HEIGHT + 8;
    return v_flex().id("cockpit-delegations").flex_none()
      .child(sectionTitle("Délégations", t, { icon: ICONS.send, count: view.countText }))
      .child(v_flex().id("cockpit-delegations-rows").max_h(cap).overflow_y_scroll().px(6).pb(4).gap(2).children(rows));
  }
}

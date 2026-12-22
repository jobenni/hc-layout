// The threads in the order they were visited, shown while a key walks through them (client-recent.js). It says where
// the walk stands and goes by itself: the thread is already open behind it, so it takes neither keyboard nor pointer.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, openOverlay, run } from "herdr";
import { openThread, shownThread } from "../client-navigation.js";
import { WALK_MS, walkShown, walkVisits } from "../client-recent.js";
import { latestShell } from "../client.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";
import { projectTile, stateLabel } from "./sidebar-row.js";

const WIDTH = 460;
const WALKED = "recent-walked";
const shown = { overlay: null };

/** 1 opens the thread visited before, -1 comes back towards the last one. */
export function walkRecent(engine, cx, direction) {
  const known = (latestShell()?.threads ?? []).filter(({ archivedAt }) => !archivedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(({ id }) => id);
  const id = walkVisits(direction, { known, shown: shownThread(), now: Date.now() });
  if (id === null) return;
  openThread(id);
  if (latestShell().threads.find((thread) => thread.id === id)?.unread) engine.act(cx, "thread.mark", { id, read: true });
  if (shown.overlay === null) shown.overlay = openOverlay({ mod: "benni-code", props: { role: "recent" }, kind: "window", frame: "none", width: WIDTH });
  else run(`benni-code.${WALKED}`);
}

export class RecentScreen {
  constructor(_engine, { overlay }) { this.overlay = overlay; }

  init(cx) { this.wait(cx); }
  command(name, cx) { if (name === WALKED) this.wait(cx); }
  closed() { shown.overlay = null; }

  wait(cx) {
    const round = this.round = (this.round ?? 0) + 1;
    cx.timer.after(WALK_MS + 20, () => {
      if (this.round !== round) return;
      shown.overlay = null;
      closeOverlay(this.overlay);
    });
    cx.notify();
  }

  render() {
    const t = tokens();
    const walk = walkShown(Date.now());
    const shell = latestShell();
    const names = new Map((shell?.projects ?? []).map(({ id, name }) => [id, name]));
    const line = (id, index) => {
      const thread = shell?.threads.find((one) => one.id === id);
      if (!thread) return div();
      const name = names.get(thread.project) ?? "Sans projet";
      return h_flex().h(36).px(10).gap(10).flex_none().items_center().rounded(RADIUS.lg).when(index === walk.index, (el) => el.bg(t.pressed))
        .child(projectTile(name, 18)).child(div().flex_1().min_w(0).truncate().text_color(index === walk.index ? t.foreground : t.muted).child(thread.title)).child(stateLabel(thread, t, Date.now()));
    };
    return v_flex().id("recent").w_full().p(6).gap(1).rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg().text_size(TEXT.body).text_color(t.foreground)
      .children((walk?.ids ?? []).map(line));
  }
}

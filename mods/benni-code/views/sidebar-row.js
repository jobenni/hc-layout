// One thread of the sidebar: a three-line card, or a single line in the folded groups.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";

import { icon, spinner } from "../ui/icons.js";
import { ago, dateTime, modelName, tildePath, ticking, until } from "../ui/format.js";
import { iconButton } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { pointerMenu, popover, surface } from "../ui/menu.js";
import { RADIUS, TEXT, isDark, tokens, zoomOf } from "../ui/tokens.js";
import { openPullRequest } from "./pull-requests-open.js";
import { markThreads, titleField } from "./sidebar-actions.js";
import { ThreadMenu } from "./sidebar-menu.js";
import { monogram, pullRequestMark, statusMark, tomorrowMorning } from "./sidebar-model.js";
import { execHome } from "../client.js";

const CARD_AFTER_MS = 700;
/** Where the menu opens when a key asks for it. */
const KEY_MENU_AT = { x: 40, y: 34 };

export function projectTile(name, size = 16) {
  const mark = monogram(name);
  return h_flex().size(size).flex_none().items_center().justify_center().rounded(RADIUS.sm).bg(withAlpha(mark.color, 0.22)).text_color(mark.color)
    .text_size(Math.round(size * 0.62)).font_bold().child(mark.letter);
}

/** The thread's state, or its age when nothing calls for attention. */
export function stateLabel(thread, t, now) {
  const mark = statusMark(thread);
  if (!mark) return div().flex_none().text_size(TEXT.note).text_color(t.faint).child(ago(thread.updatedAt, now));
  const color = t[mark.tone];
  const elapsed = mark.since ? now - Date.parse(mark.since) : null;
  return h_flex().flex_none().gap(4).items_center().text_size(TEXT.note).font_medium().text_color(color)
    .child(mark.icon === "spinner" ? spinner(13, color) : icon(mark.icon, 13, color))
    .child(elapsed !== null && elapsed >= 60000 ? `${mark.label} ${ticking(elapsed).split(" ")[0]}` : mark.label);
}

export function pullRequestLabel(id, pullRequest, t, onPress) {
  const mark = pullRequestMark(pullRequest);
  return h_flex().id(id).flex_none().gap(3).items_center().rounded(RADIUS.sm).text_size(TEXT.note).text_color(t[mark.tone]).tooltip(mark.hint).cursor_pointer()
    .hover((s) => s.underline()).on_click((_event, cx) => { cx.stop_propagation(); onPress(cx); })
    .child(icon(mark.icon, 13)).child(mark.text);
}

function surfaceOf(id, t, { active, selected, faded, cursor }) {
  return div().id(id).relative().w_full().flex_none().rounded(RADIUS.md).cursor_pointer()
    .when(faded, (el) => el.opacity(0.45))
    .when(cursor, (el) => el.child(div().absolute().inset_0().rounded(RADIUS.md).border_1().border_color(t.primary)))
    .when(active, (el) => el.bg(t.sidebarActive).when(!isDark(), (light) => light.border_1().border_color(t.border)))
    .when(!active && selected, (el) => el.bg(withAlpha(t.primary, 0.22)))
    .when(!active, (el) => el.hover((s) => s.bg(t.sidebarHover)));
}

/** Where a dragged row or folder would land. */
export const dropLine = (side, t) => div().absolute().left(4).right(4).h(2).rounded_full().bg(t.primary).when(side === "above", (el) => el.top(-1)).when(side === "below", (el) => el.bottom(-1));

/**
 * One thread's row, kept between renders: the pointer, a menu or a new name redraw this row alone.
 * `props` are { thread, projectName, isUnderItsProject, card, active, minute, selected, cursor, hasDraft, details, terminals, isWoken, drop, dragging, engine, list }:
 *   isUnderItsProject  a heading above already names its project: the card does not repeat it
 *   minute    moves its ages on
 *   cursor    the arrows stand on it
 *   keyMenu   { list: ThreadMenu } opened from the keyboard, which the sidebar has; keyField the same for a new title
 *   details   the ids of ROW_DETAILS to show, joined by spaces
 *   isWoken   something woke it before its hour, and nobody looked yet
 *   drop      "above" or "below" while a dragged thread would land there, else null
 *   dragging  null, "me" for the thread being dragged, "other" while another one is, "sweep" while the button of
 *             another row takes every row it goes over
 *   list      the sidebar: open(thread, event, cx), pressed(thread), draggedOver(thread, side), chosenWith(thread),
 *             dropFiles(thread, paths), sweepFrom(thread, change), sweptOver(thread)
 */
export class ThreadRow extends View {
  init(props) {
    this.given = props;
    this.hovered = false;
    this.menu = null;
    this.renaming = null;
    this.showsCard = false;
  }

  update(props) {
    this.given = props;
    if (props.dragging) this.showsCard = false;
  }

  mark(change, cx) {
    markThreads(this.given.engine, cx, [this.given.thread], change);
  }

  startRename(cx) {
    this.renaming = titleField(this.given.thread, (title, cx) => { this.renaming = null; if (title) this.mark({ title }, cx); }, cx);
    cx.notify();
  }

  /** `at`: where in the row, in its own px. */
  openMenu(at, cx) {
    const { engine, thread, list } = this.given;
    const threads = list.chosenWith(thread);
    this.showsCard = false;
    this.menu = {
      at,
      list: new ThreadMenu({ engine, threads, rename: threads.length === 1 ? (cx) => this.startRename(cx) : null, close: (cx) => { this.menu = null; cx.notify(); } }),
    };
    cx.notify();
  }

  pointed(over, cx) {
    this.hovered = over;
    this.showsCard = false;
    cx.notify();
    if (!over || this.given.dragging) return;
    const since = this.pointedSince = Date.now();
    cx.timer.after(CARD_AFTER_MS, (cx) => {
      if (!this.hovered || this.pointedSince !== since || this.menu || this.renaming || this.given.dragging) return;
      this.showsCard = true;
      cx.notify();
    });
  }

  /** Under the pointer, the state gives way to the two quickest actions. */
  quickActions(t) {
    const { thread } = this.given;
    const { list } = this.given;
    const quick = (name, glyph, hint, change) => iconButton(`${name}-${thread.id}`, glyph, hint, t, (cx) => this.mark(change(), cx), { size: 20, glyph: 13 });
    const sweeping = (name, glyph, hint, change) => quick(name, glyph, `${hint}, ou glisse sur les suivants`, () => change).on_mouse_down("left", (_event, cx) => { cx.stop_propagation(); list.sweepFrom(thread, change); });
    return h_flex().flex_none().gap(2).items_center()
      .when(!thread.snoozedUntil, (el) => el
        .child(quick("snooze", "alarm-clock", "Mettre en veille jusqu'à demain", () => ({ snoozedUntil: tomorrowMorning(Date.now()) })))
        .child(sweeping("settle", thread.settledAt ? "undo-2" : "check", thread.settledAt ? "Remettre dans les récents" : "Classer", { settled: !thread.settledAt })))
      .when(Boolean(thread.snoozedUntil), (el) => el.child(sweeping("wake", "alarm-clock-off", "Réveiller", { snoozedUntil: null })));
  }

  corner(t, now) {
    const { thread } = this.given;
    if (this.hovered && !this.renaming && !this.given.keyField && !this.given.dragging) return this.quickActions(t);
    if (!thread.snoozedUntil || Date.parse(thread.snoozedUntil) <= now) return stateLabel(thread, t, now);
    return h_flex().flex_none().gap(4).items_center().text_size(TEXT.note).text_color(t.info).child(icon("alarm-clock", 12)).child(until(thread.snoozedUntil, now));
  }

  title(t) {
    const { thread, card, active, keyField } = this.given;
    const field = this.renaming ?? keyField;
    if (field) {
      return div().flex_1().min_w(0).px(4).rounded(RADIUS.sm).border_1().border_color(t.primary).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).child(Input.new(field));
    }
    const strong = card || active;
    return div().flex_1().min_w(0).truncate().text_size(TEXT.body).when(strong, (el) => el.font_medium())
      .text_color(strong || this.hovered ? t.sidebarForeground : withAlpha(t.faint, 0.85)).child(thread.title);
  }

  /** A row that cannot be drawn whole is still a title that opens its thread, and leaves the others alone. */
  render() {
    try {
      return this.whole();
    } catch (error) {
      console.log("benni-code", `ligne ${this.given.thread.id} :`, error.stack ?? String(error));
      const t = tokens();
      const { thread, list } = this.given;
      return h_flex().id(`thread-${thread.id}`).w_full().h(36).px(10).gap(8).flex_none().items_center().rounded(RADIUS.md).cursor_pointer().hover((s) => s.bg(t.sidebarHover)).tooltip(`Affichage réduit : ${error.message}`)
        .on_click((event, cx) => list.open(thread, event, cx)).child(icon("triangle-alert", 13, t.warning)).child(div().flex_1().min_w(0).truncate().child(String(thread.title)));
    }
  }

  whole() {
    const t = tokens();
    const now = Date.now();
    const { thread, projectName, card, active, selected, cursor, hasDraft, drop, dragging, list, keyMenu } = this.given;
    const menu = this.menu ?? (keyMenu && { at: KEY_MENU_AT, list: keyMenu.list });
    const pullRequest = () => pullRequestLabel(`pr-${thread.id}`, thread.pullRequest, t, () => openPullRequest({ project: thread.project, ...thread.pullRequest }));
    const row = surfaceOf(`thread-${thread.id}`, t, { active, selected: selected || menu !== null, faded: dragging === "me", cursor })
      .on_hover((over, cx) => this.pointed(over, cx))
      .on_mouse_down("left", () => { this.showsCard = false; list.pressed(thread); })
      .on_click((event, cx) => (event.click_count === 2 ? this.startRename(cx) : list.open(thread, event, cx)))
      .on_mouse_down("right", (event, cx) => { cx.stop_propagation(); this.openMenu({ x: event.local_position.x / zoomOf(), y: event.local_position.y / zoomOf() }, cx); })
      .on_drop((event) => list.dropFiles(thread, event.paths))
      .when(dragging !== null, (el) => el.on_mouse_move((event) => (dragging === "sweep" ? list.sweptOver(thread) : list.draggedOver(thread, event.local_position.y < event.bounds.height / 2 ? "above" : "below"))));
    const body = card ? this.card(t, now, projectName, pullRequest) : h_flex().h(36).px(10).gap(10).items_center()
      .child(div().opacity(0.6).child(projectTile(projectName))).child(this.title(t))
      .when(hasDraft, (el) => el.child(icon("pencil", 12, t.faint)))
      .when(thread.pullRequest !== null, (el) => el.child(pullRequest()))
      .child(this.corner(t, now));
    return row.child(body)
      .when(drop !== null, (el) => el.child(dropLine(drop, t)))
      .when(this.showsCard, (el) => el.child(this.hoverCard(t, now)))
      .when(menu !== null, (el) => el.child(pointerMenu(`menu-${thread.id}`, menu.at, menu.list.render(`menu-list-${thread.id}`, t), menu.list.close)));
  }

  get project() { return this.given.engine.shell?.projects.find((one) => one.id === this.given.thread.project) ?? null; }
  get models() {
    const { shell } = this.given.engine;
    return shell?.accounts.find((account) => account.configDir === this.project?.configDir)?.models ?? shell?.models ?? [];
  }

  card(t, now, projectName, pullRequest) {
    const { thread, isUnderItsProject, hasDraft, terminals, isWoken, engine } = this.given;
    const shows = new Set(this.given.details.split(" "));
    const account = shows.has("account") ? engine.shell?.accounts.find(({ configDir }) => configDir === this.project?.configDir)?.name : null;
    const model = shows.has("model") && thread.model ? modelName(thread.model, this.models) : null;
    const hasTerminals = shows.has("terminals") && terminals > 0;
    const branch = shows.has("branch") ? thread.branch : null;
    const count = (glyph, value, hint) => h_flex().id(`${glyph}-${thread.id}`).flex_none().gap(3).items_center().tooltip(hint).child(icon(glyph, 12)).child(String(value));
    const hasFacts = Boolean(branch) || Boolean(model) || Boolean(account) || hasTerminals || isWoken || thread.queued > 0 || thread.runningSubagents > 0 || thread.pullRequest !== null || thread.issues.length > 0 || hasDraft;
    const firstLine = (tile, words) => h_flex().h(20).gap(6).items_center().children(tile)
      .when(thread.pinnedAt !== null, (el) => el.child(icon("pin", 12, withAlpha(t.faint, 0.8))))
      .child(words).child(this.corner(t, now));
    const projectLine = () => firstLine([projectTile(projectName)], div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.faint).child(projectName));
    const heading = isUnderItsProject ? [firstLine([], this.title(t))] : [projectLine(), h_flex().mt(4).h(20).items_center().child(this.title(t))];
    return v_flex().px(10).py(8).children(heading)
      .when(hasFacts, (el) => el.child(h_flex().mt(2).h(16).gap(6).items_center().text_size(TEXT.note).text_color(t.faint)
        .when(Boolean(branch), (line) => line.child(icon(thread.worktree ? "folder-git-2" : "git-branch", 12)).child(div().min_w(0).truncate().child(branch)))
        .when(Boolean(model), (line) => line.child(icon("cpu", 12)).child(div().flex_none().child(model)))
        .when(Boolean(account), (line) => line.child(icon("users", 12)).child(div().flex_none().child(account)))
        .child(div().flex_1())
        .when(isWoken, (line) => line.child(h_flex().id(`woken-${thread.id}`).flex_none().gap(3).items_center().text_color(t.info).tooltip("Sorti de veille avant l'heure : il s'est passé quelque chose").child(icon("alarm-clock-off", 12)).child("Réveillé")))
        .when(hasTerminals, (line) => line.child(count("square-terminal", terminals, terminals === 1 ? "Un terminal ouvert dans ce worktree" : `${terminals} terminaux ouverts dans ce worktree`)))
        .when(hasDraft, (line) => line.child(h_flex().flex_none().gap(3).items_center().child(icon("pencil", 11)).child("Brouillon")))
        .when(thread.queued > 0, (line) => line.child(count("clock", thread.queued, "Messages en attente")))
        .when(thread.runningSubagents > 0, (line) => line.child(count("bot", thread.runningSubagents, "Sous-agents en cours")))
        .when(thread.issues.length > 0, (line) => line.child(count("circle-dot", thread.issues.length === 1 ? `#${thread.issues[0].number}` : thread.issues.length, thread.issues.map((issue) => `#${issue.number} ${issue.title}`).join(" · "))))
        .when(thread.watch !== null, (line) => line.child(h_flex().id(`watch-${thread.id}`).flex_none().tooltip("Pull request surveillée").child(icon("eye", 12, t.info))))
        .when(thread.pullRequest !== null, (line) => line.child(pullRequest()))));
  }

  /** What the row has no room for, beside it once the pointer rests there. */
  hoverCard(t, now) {
    const { thread, projectName } = this.given;
    const mark = statusMark(thread);
    const line = (glyph, text, color = null) => h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted).child(icon(glyph, 13, color)).child(div().flex_1().min_w(0).truncate().child(text));
    const pull = thread.pullRequest ? pullRequestMark(thread.pullRequest) : null;
    const content = surface(`card-${thread.id}`, t).w(320).p(12).gap(6)
      .child(div().whitespace_normal().text_size(TEXT.body).font_medium().child(thread.title))
      .when(thread.status.kind === "failed", (el) => el.child(div().whitespace_normal().text_size(TEXT.note).text_color(t.error).child(thread.status.message)))
      .child(line("folder", `${projectName} · ${tildePath(thread.folder, execHome())}`))
      .when(Boolean(thread.branch), (el) => el.child(line(thread.worktree ? "folder-git-2" : "git-branch", thread.branch)))
      .when(pull !== null, (el) => el.child(line(pull.icon, `${pull.text} ${thread.pullRequest.title}`, t[pull.tone])))
      .child(line("cpu", modelName(thread.model, this.models)))
      .when(thread.snoozedUntil !== null, (el) => el.child(line("alarm-clock", until(thread.snoozedUntil, now) === "sans date" ? "En veille, sans date" : `En veille jusqu'au ${dateTime(thread.snoozedUntil, now)}`)))
      .child(line("clock", [mark?.label, `dernière activité ${ago(thread.updatedAt, now) === "à l'instant" ? "à l'instant" : `il y a ${ago(thread.updatedAt, now)}`}`].filter(Boolean).join(" · ")));
    return div().absolute().top(0).right(-6).size(1).child(popover(`card-of-${thread.id}`, div().size(1), content, (_cx) => { this.showsCard = false; }, { gap: 0 }));
  }
}

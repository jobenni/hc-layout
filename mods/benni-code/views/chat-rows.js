// The conversation's rows. Each is a retained view: only the rows whose items changed are described again.

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { exec } from "herdr";
import { openThread } from "../client-navigation.js";
import { badge, button, chip, iconButton, notice } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { diffStat, diffView } from "../ui/diff.js";
import { baseName, clock, dollars, duration, plural, shortPath } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { codeBlock, markdown } from "../ui/markdown.js";
import { menuSurface, pointerMenu, popover, surface } from "../ui/menu.js";
import { loadPicture } from "../ui/pictures.js";
import { BODY_LINE, RADIUS, TEXT, monoFont, tokens, zoomOf } from "../ui/tokens.js";
import { openPicture } from "./chat-picture.js";
import { parseFileLink, planPath, readLines, searchHits, thoughtLine, toolIcon, workSummary } from "./chat-timeline.js";
import { attachmentKind, mentionsIn, pullsIn, threadsIn } from "./composer-model.js";
import { languageOf } from "./diff-syntax.js";
import { openFileInPanel } from "./files-request.js";
import { chatWidth } from "./settings-preferences.js";
import { followLink } from "./side-links.js";
import { pullRequestMark } from "./sidebar-model.js";
import { execHome } from "../client.js";

const PLAN_LINES_FOLDED = 14;
const FILES_FOLDED = 6;
const OUTPUT_MAX = 20000;
const USER_LINES_FOLDED = 18;
const HITS_SHOWN = 40;
/** The tallest a command's output is at first; its lower edge can be dragged from there. */
const OUTPUT_TALLEST = 300;
const OUTPUT_SMALLEST = 80;
const LINES_TO_RESIZE = 14;
/** Messages this app wrote by itself. */
const AUTOMATIC = { watch: "Nouvelles de la pull request", resume: "Reprise après la limite" };

const wholePath = (path, folder) => (path.startsWith("/") ? path : path.startsWith("~/") ? execHome() + path.slice(1) : `${folder}/${path}`);

/** The words of a message as they are shown: what it cites by its name alone. */
function shortened(text) {
  const cited = [...threadsIn(text).map((one) => ({ ...one, words: `« ${one.title} »` })), ...pullsIn(text).map((one) => ({ ...one, words: `#${one.number}` }))].sort((a, b) => b.start - a.start);
  return cited.reduce((left, { start, end, words }) => left.slice(0, start) + words + left.slice(end), text);
}

/** A link of a message: the web in the browser, a picture above the window, a file in the panel. */
function openLink(url, folder, cx) {
  if (/^https?:/.test(url)) return followLink(url, cx);
  const { path, line } = parseFileLink(url);
  const whole = wholePath(path, folder);
  if (attachmentKind(whole) === "image") openPicture(whole);
  else openFileInPanel({ path: whole, line });
}

const line = () => h_flex().w_full().min_w(0).min_h(24).gap(8).items_center().text_size(TEXT.body).line_height(BODY_LINE);

/**
 * One row of the conversation. `props` are { row, folder, marks, links, thread }:
 *   links    the pull requests and issues of our projects an answer links to (chat-links.js), each with `item`, its title and state
 *   marks    the matches of the search to paint, as ui/markdown.js takes them
 *   thread   the conversation: isReadOnly (nothing but reading and citing), canRestoreFiles(), rewind(item, files, cx), forkAt(item, cx), cite(text, cx),
 *            selected(text, cx), run(code, cx), openDiff(cx), openInEditor?(path, cx), savePlan(path, markdown, cx), measured?(row key, height)
 */
export class TimelineRow extends View {
  init(props, cx) {
    this.given = props;
    this.open = new Set();
    this.pictures = new Map();
    /** { key, at, path } of the file whose menu is open. */
    this.fileMenu = null;
    /** Step key → how tall its output was dragged. */
    this.heights = new Map();
    /** { key, from, tallest } while the lower edge of an output is dragged. */
    this.resizing = null;
    const { item } = props.row;
    for (const { path } of item?.kind === "user" ? item.attachments.filter((one) => one.kind === "image") : []) {
      cx.spawn(async (cx) => {
        this.pictures.set(path, await loadPicture(path));
        cx.notify();
      });
    }
  }

  update(props) {
    this.given = props;
  }

  flip(key, cx) {
    if (!this.open.delete(key)) this.open.add(key);
    cx.notify();
  }

  render() {
    const t = tokens();
    const { row } = this.given;
    const body = row.kind === "work" ? this.work(row, t) : this.item(row.item, t);
    const zoom = zoomOf();
    return div().id("row").when(this.resizing !== null, (el) => el.on_window_mouse_move((event, cx) => this.resize(event, cx)).on_window_mouse_up("left", (_event, cx) => { this.resizing = null; cx.notify(); })).w_full().flex_none().flex().justify_center().px(20)
      .on_size_change((size) => this.given.thread.measured?.(row.key, size.height / zoom))
      .child(div().w_full().min_w(0).max_w(chatWidth()).px(4).child(body));
  }

  item(item, t) {
    switch (item.kind) {
      case "user": return this.user(item, t);
      case "assistant": return this.assistant(item, t);
      case "plan": return this.plan(item, t);
      case "turnEnd": return this.turnEnd(item, this.given.row.answer, t);
      default: return this.notice(item, t);
    }
  }

  resize(event, cx) {
    const { key, tallest } = this.resizing;
    if (event.pressed_button !== "left") { this.resizing = null; return cx.notify(); }
    this.resizing.from ??= event.position.y;
    this.heights.set(key, Math.max(OUTPUT_SMALLEST, tallest + (event.position.y - this.resizing.from) / zoomOf()));
    cx.notify();
  }

  /** A frame whose lower edge can be dragged: `draw(tallest)` gives it. */
  sizable(key, draw) {
    const tallest = this.heights.get(key) ?? OUTPUT_TALLEST;
    return v_flex().w_full().child(draw(tallest))
      .child(div().id(`${key}-edge`).h(8).w_full().flex_none().flex().items_center().justify_center().cursor_row_resize().tooltip("Glisser pour agrandir ou réduire")
        .on_mouse_down("left", (_event, cx) => { cx.stop_propagation(); this.resizing = { key, from: null, tallest }; cx.notify(); })
        .child(div().w(36).h(3).rounded_full().bg(tokens().borderStrong)));
  }

  /** What a right-click on a file offers; `el` is what was clicked. */
  withFileMenu(el, key, path, t) {
    const { folder, thread } = this.given;
    const whole = wholePath(path, folder);
    const close = (cx) => { this.fileMenu = null; cx.notify(); };
    const zoom = zoomOf();
    const items = [
      { label: "Ouvrir dans le panneau", icon: "panel-right", run: () => openFileInPanel({ path: whole }) },
      thread.openInEditor && { label: "Ouvrir dans l'éditeur", icon: "code", run: (cx) => thread.openInEditor(whole, cx) },
      { label: "Copier le chemin", icon: "copy", run: (cx) => cx.write_to_clipboard(whole) },
      { label: "Montrer dans le Finder", icon: "folder-open", run: () => exec("open", ["-R", whole]) },
    ];
    return el.relative().on_mouse_down("right", (event, cx) => { cx.stop_propagation(); this.fileMenu = { key, at: { x: event.local_position.x / zoom, y: event.local_position.y / zoom } }; cx.notify(); })
      .when(this.fileMenu?.key === key, (held) => held.child(pointerMenu(`${key}-menu`, this.fileMenu.at, menuSurface(`${key}-menu-list`, t, items, close, { width: 220 }), close)));
  }

  user(item, t) {
    const lines = shortened(item.text).split("\n");
    const long = lines.length > USER_LINES_FOLDED;
    const shown = long && !this.open.has("text") ? `${lines.slice(0, USER_LINES_FOLDED).join("\n")}…` : lines.join("\n");
    const images = item.attachments.filter((one) => one.kind === "image");
    const files = item.attachments.filter((one) => one.kind === "file");
    const cited = [...new Set(mentionsIn(item.text).map(({ path }) => path))];
    const others = [
      ...threadsIn(item.text).map(({ id, title }, index) => chip(`cited-thread-${index}`, title, t, { icon: "message-square", onPress: () => openThread(id) })),
      ...pullsIn(item.text).map(({ number, url }, index) => chip(`cited-pull-${index}`, `#${number}`, t, { icon: "git-pull-request", onPress: (cx) => openLink(url, this.given.folder, cx) })),
    ];
    const found = this.given.marks.length > 0;
    const isCurrent = this.given.marks.some((mark) => mark.current);
    return v_flex().id(`user-${item.id}`).w_full().pt(20).pb(8).gap(4).items_end()
      .when(images.length > 0, (el) => el.child(h_flex().gap(8).flex_wrap().justify_end().children(images.map((one, index) => this.picture(one, index, t)))))
      .when(files.length > 0, (el) => el.child(h_flex().gap(6).children(files.map((one, index) => chip(`file-${index}`, one.name, t, { icon: "file", onPress: () => exec("open", [one.path]) })))))
      .when(item.text !== "", (el) => el.child(div().max_w("80%").min_w(0).p(12).rounded(RADIUS.card).bg(t.message).when(found, (bubble) => bubble.border_2().border_color(withAlpha(t.warning, isCurrent ? 0.9 : 0.4))).text_size(TEXT.body).line_height(BODY_LINE).text_color(t.foreground).whitespace_normal().child(shown)))
      .when(long, (el) => el.child(this.fold("text", "Afficher tout", "Réduire", t)))
      .when(cited.length + others.length > 0, (el) => el.child(h_flex().max_w("80%").gap(6).flex_wrap().justify_end().children(cited.map((path, index) => this.withFileMenu(chip(`cited-${index}`, baseName(path), t, { icon: "file", onPress: (cx) => openLink(path, this.given.folder, cx) }), `cited-${index}`, path, t))).children(others)))
      .child(h_flex().gap(2).items_center().text_size(TEXT.note).text_color(t.faint)
        .when(Boolean(item.automatic), (el) => el.child(badge(AUTOMATIC[item.automatic], t.info, { icon: "zap" })))
        .child(clock(item.at, Date.now()))
        .when(!this.given.row.isFirst && !this.given.thread.isReadOnly, (el) => el.child(this.rewindButton(item, t)))
        .child(iconButton("copy-user", "copy", "Copier le message", t, (cx) => cx.write_to_clipboard(item.text), { size: 22, glyph: 12 })));
  }

  /** Back to before this message, whose text returns to the composer; the files too when nobody shares them. */
  rewindButton(item, t) {
    const close = (cx) => { this.rewinding = false; cx.notify(); };
    const { thread } = this.given;
    const go = (files) => (cx) => { close(cx); thread.rewind(item, files, cx); };
    const canRestore = thread.canRestoreFiles();
    const question = surface(`rewind-${item.id}`, t).w(330).p(14).gap(10)
      .child(div().text_size(TEXT.body).font_medium().child("Revenir avant ce message ?"))
      .child(div().whitespace_normal().text_size(TEXT.note).text_color(t.muted).child("Ce qui suit quitte la conversation, et ton message revient dans la zone de saisie pour être modifié."))
      .child(v_flex().gap(6)
        .child(button("rewind-talk", "Garder les fichiers tels quels", "primary", t, go(false)))
        .child(button("rewind-files", "Restaurer aussi les fichiers", "outline", t, go(true), { disabled: !canRestore, hint: canRestore ? "Annule ce que Claude a modifié depuis ; les effets de ses commandes restent" : "Seulement dans un worktree : ce dossier est partagé" }))
        .when(!canRestore, (el) => el.child(div().whitespace_normal().text_size(TEXT.small).text_color(t.faint).child("Restaurer les fichiers demande un worktree : ce dossier est partagé.")))
        .child(button("rewind-cancel", "Annuler", "ghost", t, close)));
    const trigger = iconButton(`rewind-open-${item.id}`, "undo-2", "Revenir avant ce message et le modifier", t, (cx) => { this.rewinding = !this.rewinding; cx.notify(); }, { size: 22, glyph: 12, on: this.rewinding === true });
    return popover(`rewind-popover-${item.id}`, trigger, this.rewinding ? question : null, close, { corner: "top_right" });
  }

  /** A thumbnail; its name shows until it is there, or for good when the file is gone. */
  picture({ name, path }, index, t) {
    return div().id(`image-${index}`).relative().w(220).h(150).rounded(RADIUS.card).overflow_hidden().border_1().border_color(t.border).bg(t.card).cursor_pointer().tooltip(name)
      .on_click(() => openPicture(path))
      .child(v_flex().absolute().inset_0().px(12).gap(6).items_center().justify_center().text_size(TEXT.note).text_color(t.faint).child(icon("image", 18)).child(div().w_full().truncate().text_center().child(name)))
      .when(Boolean(this.pictures.get(path)), (el) => el.child(image(this.pictures.get(path)).absolute().inset_0().size_full()));
  }

  assistant(item, t) {
    return v_flex().id(`assistant-${item.id}`).w_full().py(6).gap(4)
      .child(markdown(`md-${item.id}`, item.markdown, t, { ...this.reading(), marks: this.given.marks }))
      .when((this.given.links ?? []).length > 0, (el) => el.child(h_flex().pt(2).gap(6).flex_wrap().children(this.given.links.map((link) => this.linkChip(link, t)))));
  }

  /** « #126 Recherche par patient »: what a link of the answer leads to, with its state now. */
  linkChip({ item, ...link }, t) {
    const mark = link.kind === "pull" && item ? pullRequestMark({ checks: "none", ...item, number: link.number }) : null;
    const look = mark ? [mark.icon, t[mark.tone]] : link.kind === "pull" ? ["git-pull-request", t.muted] : [item?.state === "closed" ? "circle-check" : "circle-dot", item?.state === "closed" ? t.question : t.success];
    return h_flex().id(`link-${link.kind}-${link.number}`).h(28).max_w(420).px(9).gap(7).flex_none().items_center().rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.card).text_size(TEXT.note).cursor_pointer().hover((s) => s.bg(t.hover))
      .tooltip(mark?.hint ?? item?.title ?? link.url).on_click((_event, cx) => { cx.stop_propagation(); followLink(link.url, cx); })
      .child(icon(look[0], 14, look[1])).child(div().flex_none().text_color(t.muted).child(`#${link.number}`)).child(div().min_w(0).truncate().child(item?.title ?? (link.kind === "pull" ? "Pull request" : "Issue")));
  }

  /** What a reader can do in Claude's text. */
  reading() {
    const { folder, thread } = this.given;
    return { onLink: (url, cx) => openLink(url, folder, cx), onSelect: (text, cx) => thread.selected(text, cx), onRun: thread.isReadOnly ? null : (code, cx) => thread.run(code, cx) };
  }

  fold(key, more, less, t) {
    const open = this.open.has(key);
    return h_flex().id(`fold-${key}`).h(24).px(6).gap(4).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.note).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_event, cx) => this.flip(key, cx))
      .child(icon(open ? "chevron-up" : "chevron-down", 13)).child(open ? less : more);
  }

  work({ items, live, failed }, t) {
    const open = this.open.has("work");
    const last = items.at(-1);
    const running = items.filter((item) => item.kind === "tool" && item.status === "running");
    const summary = line().id("work").text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => this.flip("work", cx))
      .child(div().flex_none().text_color(t.muted).child(live ? spinner(15, t.info) : icon("hammer", 15)))
      .child(div().min_w(0).truncate().child(workSummary(items)))
      .when(failed > 0, (el) => el.child(badge(plural(failed, "échec"), t.error)))
      .child(icon(open ? "chevron-down" : "chevron-right", 14));
    const shown = open ? items : live ? (running.length > 0 ? running : [last]) : [];
    return v_flex().w_full().py(4).gap(2).child(summary)
      .when(shown.length > 0, (el) => el.child(v_flex().w_full().pl(7).ml(7).gap(2).border_l_1().border_color(t.border).children(shown.map((item) => this.step(item, t)))));
  }

  step(item, t) {
    const key = `step-${item.id}`;
    const open = this.open.has(key);
    if (item.kind === "thinking") {
      return v_flex().w_full().pl(10)
        .child(line().id(key).text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => this.flip(key, cx))
          .child(icon("brain", 15))
          .child(div().flex_1().min_w(0).truncate().child(thoughtLine(item.text) || "Réflexion"))
          .when(item.durationMs !== null, (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(duration(item.durationMs)))))
        .when(open, (el) => el.child(div().pl(23).py(4).text_color(t.muted).child(markdown(`${key}-md`, item.text, { ...t, foreground: t.muted }))));
    }
    const bad = item.status === "failed" || item.status === "denied";
    const hasMore = item.output !== "" || item.diff !== null || item.tool === "Bash";
    return v_flex().w_full().pl(10)
      .child(line().id(key).text_color(t.muted)
        .when(hasMore, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => this.flip(key, cx)))
        .child(item.status === "running" ? spinner(15, t.info) : icon(toolIcon(item.tool), 15, bad ? t.error : null))
        .child(div().flex_none().text_color(bad ? t.error : withAlpha(t.foreground, 0.85)).child(item.title))
        .child(div().flex_1().min_w(0).truncate().child(shortPath(item.detail, this.given.folder, execHome())))
        .when(item.diff !== null, (el) => el.child(diffStat(item.diff.added, item.diff.removed, t)))
        .when(item.status === "denied", (el) => el.child(badge("Refusé", t.error)))
        .when(item.durationMs !== null && item.durationMs >= 1000, (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(duration(item.durationMs))))
        .when(hasMore, (el) => el.child(icon(open ? "chevron-down" : "chevron-right", 13))))
      .when(open, (el) => el.child(this.stepBody(item, t)));
  }

  stepBody(item, t) {
    const command = item.tool === "Bash" ? String(item.input?.command ?? item.detail) : null;
    const output = item.output.length > OUTPUT_MAX ? `${item.output.slice(0, OUTPUT_MAX)}\n…` : item.output;
    const hasFailed = item.status === "failed";
    const hits = hasFailed ? [] : searchHits(item);
    const path = item.tool === "Read" && !hasFailed ? String(item.input?.file_path ?? item.detail) : null;
    const frame = (code, options) => (code.split("\n").length < LINES_TO_RESIZE ? codeBlock(`output-${item.id}`, code, t, { tallest: OUTPUT_TALLEST, ...options }) : this.sizable(`output-${item.id}`, (tallest) => codeBlock(`output-${item.id}`, code, t, { tallest, ...options })));
    const result = () => {
      if (hits.length > 0) return this.hits(item, hits, t);
      if (path === null) return frame(output, { title: hasFailed ? "erreur" : "résultat", tint: hasFailed ? t.error : t.muted });
      const { code, from } = readLines(output);
      return frame(code, { title: from > 1 ? `${baseName(path)}, depuis la ligne ${from}` : baseName(path), language: languageOf(path) });
    };
    return v_flex().w_full().pl(23).py(6).gap(8)
      .when(command !== null, (el) => el.child(codeBlock(`command-${item.id}`, command, t, { title: "commande", tallest: 160, language: "bash" })))
      .when(item.diff !== null, (el) => el.child(diffView(`diff-${item.id}`, item.diff, t)))
      .when(item.diff === null && output !== "", (el) => el.child(result()));
  }

  /** What a search found, each line leading to its place in the file. */
  hits(item, hits, t) {
    const key = `hits-${item.id}`;
    const shown = this.open.has(key) ? hits : hits.slice(0, HITS_SHOWN);
    const { folder } = this.given;
    return v_flex().w_full().gap(2)
      .child(v_flex().id(key).w_full().max_h(OUTPUT_TALLEST).overflow_y_scroll().p(4).rounded(RADIUS.lg).border_1().border_color(t.border).bg(t.code).children(shown.map(({ path, line, text }, index) =>
        this.withFileMenu(h_flex().id(`${key}-${index}`).h(24).w_full().flex_none().px(8).gap(8).items_center().rounded(RADIUS.sm).text_size(TEXT.note).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(path)
          .on_click((_event, cx) => openLink(line === null ? path : `${path}:${line}`, folder, cx))
          .child(icon("file", 12, t.muted)).child(div().flex_none().max_w("55%").truncate().child(shortPath(path, folder, execHome())))
          .when(line !== null, (el) => el.child(div().flex_none().text_color(t.info).child(String(line))))
          .child(div().flex_1().min_w(0).truncate().font_family(monoFont()).text_color(t.muted).child(text)), `${key}-${index}`, path, t))))
      .when(hits.length > HITS_SHOWN, (el) => el.child(this.fold(key, `Afficher ${hits.length - HITS_SHOWN} de plus`, "Afficher moins", t)));
  }

  plan(item, t) {
    const lines = item.markdown.split("\n");
    const title = lines.find((one) => one.startsWith("#"))?.replace(/^#+\s*/, "") ?? "Plan proposé";
    const rest = lines.filter((one) => one.replace(/^#+\s*/, "") !== title);
    const long = rest.length > PLAN_LINES_FOLDED;
    const text = long && !this.open.has("plan") ? rest.slice(0, PLAN_LINES_FOLDED).join("\n") : rest.join("\n");
    const state = { proposed: ["Proposé", t.question], accepted: ["Accepté", t.success], refused: ["Refusé", t.error] }[item.state];
    return v_flex().w_full().my(8).p(20).gap(14).rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.card)
      .child(h_flex().gap(8).items_center()
        .child(badge("Plan", t.muted)).child(div().flex_1().min_w(0).truncate().text_size(TEXT.body).font_medium().child(title))
        .child(badge(state[0], state[1]))
        .when(!this.given.thread.isReadOnly, (el) => el.child(this.savePlanButton(item, title, t)))
        .child(iconButton("copy-plan", "copy", "Copier le plan", t, (cx) => cx.write_to_clipboard(item.markdown), { size: 24 })))
      .child(markdown(`plan-${item.id}`, text, t, this.reading()))
      .when(long, (el) => el.child(h_flex().justify_center().child(this.fold("plan", "Déplier le plan", "Replier le plan", t))));
  }

  /** The plan as a file of the thread's folder, which must not exist yet. */
  savePlanButton(item, title, t) {
    const close = (cx) => { this.planField = null; cx.notify(); };
    const open = (cx) => {
      if (this.planField) return close(cx);
      this.planField = InputState.new({ value: planPath(title) });
      this.planField.on("submit", (_event, cx) => save(cx));
      cx.timer.after(30, () => this.planField?.focus());
      cx.notify();
    };
    const save = (cx) => {
      const path = this.planField.value().trim();
      if (!path) return;
      close(cx);
      this.given.thread.savePlan(path, item.markdown, cx);
    };
    const form = this.planField ? surface("plan-file", t).w(340).p(12).gap(10)
      .child(div().text_size(TEXT.note).text_color(t.muted).child("Fichier à créer, depuis le dossier du thread"))
      .child(h_flex().h(30).px(10).items_center().rounded(RADIUS.lg).border_1().border_color(t.primary).child(Input.new(this.planField)))
      .child(h_flex().justify_end().gap(6).child(button("plan-file-cancel", "Annuler", "ghost", t, close, { height: 24 })).child(button("plan-file-save", "Enregistrer", "primary", t, save, { height: 24 }))) : null;
    return popover("plan-file-popover", iconButton("save-plan", "download", "Enregistrer dans un fichier", t, open, { size: 24 }), form, close, { corner: "top_right" });
  }

  turnEnd(item, answer, t) {
    const { files } = item;
    const added = files.reduce((sum, file) => sum + file.added, 0);
    const removed = files.reduce((sum, file) => sum + file.removed, 0);
    const shown = this.open.has("files") ? files : files.slice(0, FILES_FOLDED);
    const { thread } = this.given;
    const act = (id, glyph, hint, press) => iconButton(`${id}-${item.id}`, glyph, hint, t, press, { size: 24, glyph: 13 });
    const facts = h_flex().h(26).gap(6).items_center().text_size(TEXT.note).text_color(t.faint)
      .child(clock(item.at, Date.now())).child("·").child(duration(item.durationMs))
      .when(item.costUsd > 0, (el) => el.child("·").child(dollars(item.costUsd)))
      .when(Boolean(answer), (el) => el.child(h_flex().ml(4).gap(0).items_center()
        .child(act("copy-answer", "copy", "Copier la réponse", (cx) => cx.write_to_clipboard(answer.markdown)))
        .child(act("cite-answer", "reply", "Citer la réponse dans mon message", (cx) => thread.cite(answer.markdown, cx)))
        .when(!thread.isReadOnly, (row) => row.child(act("fork-answer", "git-fork", "Dupliquer la conversation jusqu'ici", (cx) => thread.forkAt(answer, cx))))));
    if (files.length === 0) return facts;
    return v_flex().w_full().py(4).gap(4)
      .child(v_flex().w_full().rounded(RADIUS.xl).border_1().border_color(t.border).bg(t.card).overflow_hidden()
        .child(h_flex().h(36).pl(12).pr(6).gap(8).items_center().border_b_1().border_color(t.borderSoft).text_size(TEXT.row).font_medium()
          .child(icon("file-diff", 15, t.muted)).child(plural(files.length, "fichier modifié", "fichiers modifiés")).child(diffStat(added, removed, t)).child(div().flex_1())
          .when(!thread.isReadOnly, (el) => el.child(button("open-diff", "Voir les changements", "ghost", t, (cx) => thread.openDiff(cx), { height: 24 }))))
        .children(shown.map((file, index) => this.withFileMenu(h_flex().id(`changed-${index}`).h(28).px(12).gap(8).items_center().text_size(TEXT.row).cursor_pointer().hover((s) => s.bg(t.hover)).tooltip(file.path)
          .on_click((_event, cx) => openLink(file.path, this.given.folder, cx))
          .child(div().flex_none().child(baseName(file.path))).child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.faint).child(file.path.split("/").slice(0, -1).join("/")))
          .child(diffStat(file.added, file.removed, t)), `changed-${index}`, file.path, t)))
        .when(files.length > FILES_FOLDED, (el) => el.child(div().p(4).child(this.fold("files", `Afficher ${files.length - FILES_FOLDED} de plus`, "Afficher moins", t)))))
      .child(facts);
  }

  notice(item, t) {
    if (item.tone !== "info") return div().w_full().py(6).child(notice(`notice-${item.id}`, item.text, item.tone, t));
    return h_flex().w_full().py(8).gap(10).items_center().text_size(TEXT.note).text_color(t.faint)
      .child(div().flex_1().h(1).bg(t.border)).child(div().max_w("80%").text_center().whitespace_normal().child(item.text)).child(div().flex_1().h(1).bg(t.border));
  }
}


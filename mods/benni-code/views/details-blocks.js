// What each block of the details card draws. A renderer gets { card, detail, shell, t, git, now } and gives an
// element, or null when it has nothing to show: a block fed by another module stays hidden until its data comes.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";

import { goTo, openThread, writeInComposer } from "../client-navigation.js";
import { badge, button, countLabel, iconButton, label, progressLine, row, section } from "../ui/controls.js";
import { withAlpha } from "../ui/color.js";
import { diffStat } from "../ui/diff.js";
import { ago, baseName, dollars, duration, modelName, plural, tildePath, tokenCount, until } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { codeBlock } from "../ui/markdown.js";
import { menuSurface, popover, surface } from "../ui/menu.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { openPage } from "./chat-panels.js";
import { PULL, SESSION, automationsOf, cacheShare, contextParts, nextGitAction, relationships, usageTone } from "./details-model.js";
import { CHECK_MARKS, checksSummary, failedChecks, sortedChecks } from "./pull-requests-model.js";
import { openIssue } from "./issues-open.js";
import { openPullRequest } from "./pull-requests-open.js";
import { openSubagent } from "./subagents-open.js";
import { conflictsPrompt, fixAllPrompt } from "./pull-requests-prompts.js";
import { isSideChat } from "./sidebar-choices.js";
import { pullRequestMark, statusMark } from "./sidebar-model.js";
import { stateLabel } from "./sidebar-row.js";
import { limitState } from "./usage-model.js";
import { execHome } from "../client.js";

/** « il y a 2 min », « à l'instant ». */
const sinceWords = (iso) => { const text = ago(iso, Date.now()); return text.startsWith("à") ? text : `il y a ${text}`; };

const LIST_MAX = 5;
const CHECKS_MAX = 12;
const PRESSURE_TONES = { none: null, elevated: "warning", severe: "error" };

const blockRow = (id, glyph, text, t, onPress = null) => row(id, t, onPress).child(icon(glyph, 16, t.muted)).child(label(text));

/** « Contexte ▬▬▬──  84k / 200k »: a label, a bar and a value on a 24 px line. */
function meterRow(id, name, percent, value, t, { tone = null, tick = null, hint = null } = {}) {
  return h_flex().id(id).h(t.dense ? 20 : 24).px(10).gap(12).items_center().rounded(RADIUS.lg).text_size(TEXT.note).hover((s) => s.bg(t.hover))
    .when(Boolean(hint), (el) => el.tooltip(hint))
    .child(div().w(76).flex_none().truncate().text_color(t.muted).child(name))
    .child(progressLine(percent, t, { tint: tone ? t[tone] : null, tick }))
    .child(div().flex_none().min_w(40).text_right().font_medium().text_color(tone ? t[tone] : withAlpha(t.foreground, 0.8)).child(value));
}

const factRow = (id, name, value, t) => h_flex().id(id).h(t.dense ? 20 : 24).px(10).gap(12).items_center().text_size(TEXT.note)
  .child(div().w(76).flex_none().text_color(t.muted).child(name)).child(div().flex_1().min_w(0).truncate().text_right().font_medium().text_color(withAlpha(t.foreground, 0.8)).child(value));

/** « 3/4 ⌄ » at the right of a title: opens or closes the block's list. */
function expander(card, key, text, t) {
  const open = card.expanded.has(key);
  return h_flex().id(`expand-${key}`).h(22).px(6).gap(4).items_center().rounded(RADIUS.sm).text_size(TEXT.small).font_medium().text_color(t.muted).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_event, cx) => card.flip(key, cx))
    .child(text).child(icon(open ? "chevron-down" : "chevron-right", 12));
}

function environment({ shell, detail, t }) {
  const project = shell.projects.find((one) => one.id === detail.summary.project);
  return project ? blockRow("environment", "monitor", `Ce Mac · ${project.name}`, t).tooltip(tildePath(project.folder, execHome())) : null;
}

function workspace({ detail, t }) {
  const { worktree, folder } = detail.summary;
  return blockRow("workspace", worktree ? "folder-git-2" : "folder", worktree ? `Worktree · ${baseName(folder)}` : "Checkout du projet", t, (cx) => cx.write_to_clipboard(folder))
    .tooltip(`${tildePath(folder, execHome())} (clic : copier le chemin)`);
}

function openIn({ card, t }) {
  const favorite = card.favoriteEditor;
  if (!favorite) return null;
  const close = (cx) => { card.expanded.delete("editors"); cx.notify(); };
  const more = iconButton("more-editors", "chevron-down", "Autre application", t, (cx) => card.flip("editors", cx), { size: t.dense ? 22 : 26, glyph: 15 });
  return blockRow("open-in", "code", `Ouvrir dans ${favorite.label}`, t, (cx) => card.openIn(favorite, cx)).pr(4)
    .when(card.editors.length > 1, (el) => el.child(popover("editors", more, card.expanded.has("editors") ? menuSurface("editor-list", t, card.editors.map((one) => ({ label: one.label, checked: one.id === favorite.id, run: (cx) => card.openIn(one, cx) })), close, { width: 180 }) : null, close, { corner: "top_right" })));
}

function scripts({ card, shell, detail, t }) {
  const project = shell.projects.find((one) => one.id === detail.summary.project);
  if (!project) return null;
  const close = (cx) => { card.scriptForm = null; cx.notify(); };
  const adding = blockRow("add-script", "plus", project.scripts.length === 0 ? "Ajouter une action du projet…" : "Ajouter une action…", t, (cx) => (card.scriptForm ? close(cx) : card.openScriptForm(cx))).text_color(t.muted);
  return v_flex().children(project.scripts.map((script) => blockRow(`script-${script.id}`, "play", script.name, t,
    (cx) => card.engine.act(cx, "machine.startScript", { project: project.id, script: script.id, folder: detail.summary.folder })).tooltip(script.command)))
    .children((card.offered?.project === project.id ? card.offered.actions : []).map((action, index) => offeredAction(card, action, index, t)))
    .child(popover("script-form", adding, card.scriptForm ? scriptForm(card, close, t) : null, close, { corner: "top_right" }));
}

const RUNS_AT = { worktree: "Elle tournera à chaque nouveau worktree.", settle: "Elle tournera quand un thread est classé, dans son worktree." };

/** An action the repository's own file offers: nothing of it runs before its whole command was shown and approved. */
function offeredAction(card, action, index, t) {
  const close = (cx) => { card.reviewing = null; cx.notify(); };
  const line = row(`offered-${index}`, t, (cx) => { card.reviewing = action; cx.notify(); }).tooltip("Proposée par le dépôt : à lire avant de l'accepter").child(icon("shield", 16, t.warning)).child(label(action.name)).child(badge("À approuver", t.warning));
  const review = card.reviewing === action ? surface(`offered-review-${index}`, t).w(340).p(12).gap(10)
    .child(div().whitespace_normal().text_size(TEXT.row).font_medium().child(`Le dépôt propose « ${action.name} »`))
    .child(codeBlock(`offered-command-${index}`, action.command, t, { title: "commande exacte", tallest: 220, language: "bash" }))
    .child(div().whitespace_normal().text_size(TEXT.note).text_color(t.muted).child(RUNS_AT[action.runAt] ?? "Elle ne tournera que quand tu la lances."))
    .child(h_flex().justify_end().gap(6).child(button(`offered-later-${index}`, "Plus tard", "ghost", t, close, { height: 24 })).child(button(`offered-approve-${index}`, "Approuver", "outline", t, (cx) => card.approve(action, cx), { height: 24 }))) : null;
  return popover(`offered-popover-${index}`, line, review, close, { corner: "top_right" });
}

/** An action of the project: its name, and the command its terminal runs. */
function scriptForm(card, close, t) {
  const { name, command } = card.scriptForm;
  const field = (label, input) => v_flex().gap(4).child(div().text_size(TEXT.small).text_color(t.muted).child(label)).child(h_flex().h(30).px(10).items_center().rounded(RADIUS.lg).border_1().border_color(t.input).child(Input.new(input)));
  return surface("script-form-surface", t).w(280).p(12).gap(10).child(field("Nom", name)).child(field("Commande", command))
    .child(h_flex().justify_end().gap(6).child(button("script-cancel", "Annuler", "ghost", t, close, { height: 24 })).child(button("script-save", "Ajouter", "primary", t, (cx) => card.addScript(cx), { height: 24, disabled: !name.value().trim() || !command.value().trim() })));
}

function branch({ card, detail, git, t }) {
  const name = git?.status.branch ?? detail.summary.branch;
  const { pullRequest } = card;
  const { issues } = detail.summary;
  const others = detail.summary.linkedPullRequests.filter(({ number }) => number !== pullRequest?.number);
  if (!name && !pullRequest && issues.length === 0 && others.length === 0) return null;
  const { ahead = 0, behind = 0 } = git?.status ?? {};
  const line = () => blockRow("branch", "git-branch", name, t, (cx) => card.openBranches(cx)).tooltip(`${name} (clic : changer de branche)`)
    .when(ahead + behind > 0, (el) => el.child(h_flex().flex_none().gap(4).text_size(TEXT.note).text_color(t.muted)
      .when(ahead > 0, (counts) => counts.child(`↑${ahead}`)).when(behind > 0, (counts) => counts.child(`↓${behind}`))))
    .child(icon("chevrons-up-down", 13, t.faint));
  return v_flex()
    .when(Boolean(name), (el) => el.child(popover("branches", line(), card.branches?.render(t) ?? null, (cx) => { card.branches = null; cx.notify(); }, { corner: "top_right" })))
    .when(Boolean(pullRequest), (el) => el.child(linkedPullRequest(card, detail.summary, pullRequest, t)))
    .children(others.map((one) => otherPullRequest(card, detail.summary, one, t)))
    .children(issues.map((issue) => linkedIssue(card, detail.summary.id, issue, t)));
}

/** A pull request the person linked, beside the one of the branch. */
function otherPullRequest(card, { id, project: own, watch }, pull, t) {
  const mark = pullRequestMark(pull);
  const isWatched = watch?.number === pull.number && watch.project === pull.project;
  const canWatch = pull.project === own && ["open", "draft"].includes(pull.state);
  return row(`linked-pull-${pull.project}-${pull.number}`, t, () => openPullRequest(pull)).pr(4).tooltip(mark.hint).child(icon(mark.icon, 16, t[mark.tone])).child(label(pull.title))
    .child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(mark.text))
    .when(canWatch || isWatched, (el) => el.child(watchEye(card, `watch-pull-${pull.number}`, id, isWatched, { number: pull.number }, t)))
    .child(iconButton(`unlink-pull-${pull.number}`, "x", "Délier la pull request", t, (cx) => card.engine.act(cx, "thread.unlinkPullRequest", { id, project: pull.project, number: pull.number }), { size: 22, glyph: 12 }));
}

const watchEye = (card, id, thread, isWatched, target, t) => iconButton(id, isWatched ? "eye-off" : "eye", isWatched ? "Ne plus surveiller" : "Surveiller : Claude repart seul sur un check en échec, un commentaire ou un conflit", t,
  (cx) => card.engine.act(cx, "thread.watch", { id: thread, on: !isWatched, ...target }), { size: 22, glyph: 13, color: isWatched ? t.info : null });

const linkedIssue = (card, thread, { project, number, title, url, state }, t) => row(`issue-${project}-${number}`, t, () => openIssue({ project, number, title, url, state })).pr(4).tooltip(`#${number} ${title}`)
  .child(icon(state === "open" ? "circle-dot" : "circle-check", 16, state === "open" ? t.success : t.question)).child(label(title)).child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(`#${number}`))
  .child(iconButton(`unlink-${project}-${number}`, "x", "Délier l'issue", t, (cx) => card.engine.act(cx, "thread.unlinkIssue", { id: thread, project, number }), { size: 22, glyph: 12 }));

/** The pull request's line; opened, its checks, those in error first, and what to do about them. */
function linkedPullRequest(card, { id, watch }, pullRequest, t) {
  const mark = pullRequestMark(pullRequest);
  const open = card.expanded.has(PULL);
  const detail = card.pull?.number === pullRequest.number ? card.pull.detail : null;
  const checks = detail ? sortedChecks(detail.checkRuns) : [];
  const failed = failedChecks(checks);
  const isLive = pullRequest.state === "open" || pullRequest.state === "draft";
  const watched = watch?.number === pullRequest.number;
  const eye = watchEye(card, "watch-pull", id, watched, {}, t);
  const note = (text, color = t.muted) => div().px(10).py(4).whitespace_normal().text_size(TEXT.note).text_color(color).child(text);
  const elsewhere = (draft) => () => goTo({ kind: "new", project: card.host.thread().summary.project, pull: { number: pullRequest.number, title: pullRequest.title }, draft });
  const ask = (id, label, glyph, prompt) => h_flex().gap(2).child(button(id, label, "outline", t, () => writeInComposer(prompt()), { icon: glyph, height: 24, hint: "Prépare le message ici, à toi de l'envoyer" }))
    .child(iconButton(`${id}-elsewhere`, "square-pen", "Dans un nouveau thread, sur la branche de la pull request", t, (cx) => elsewhere(prompt())(cx), { size: 24 }));
  return v_flex()
    .child(row("pull-request", t, (cx) => card.togglePull(cx)).tooltip(mark.hint).child(icon(mark.icon, 16, t[mark.tone])).child(label(pullRequest.title))
      .child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(mark.text)).when(isLive || watched, (el) => el.child(eye)).child(icon(open ? "chevron-down" : "chevron-right", 13, t.faint)))
    .when(watched, (el) => el.child(note(watch.readAt ? `Surveillée, lue ${sinceWords(watch.readAt)}.` : "Surveillée, première lecture en cours.", t.info)))
    .when(watched && Boolean(watch.problem), (el) => el.child(note(`Surveillance : ${watch.problem}`, t.warning)))
    .when(watched && watch.news?.waitsFor === "person", (el) => el.child(note(`Des nouvelles attendent ton accord dans la file. ${watch.news.why ?? ""}`, t.warning)))
    .when(open, (el) => el.child(v_flex().pl(16).pb(6)
      .when(!detail, (list) => list.child(note(card.pull?.problem ?? "Lecture des checks…", card.pull?.problem ? t.error : t.muted)))
      .when(detail !== null && checks.length === 0, (list) => list.child(note("Aucun check sur cette pull request.")))
      .when(checks.length > 0, (list) => list.child(note(checksSummary(checks).label)).children(checks.slice(0, CHECKS_MAX).map((check, index) => {
        const look = CHECK_MARKS[check.outcome];
        return h_flex().id(`check-${index}`).h(24).px(10).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.note).tooltip(`${[check.group, check.name].filter(Boolean).join(" / ")} : ${look.label}`)
          .when(Boolean(check.url), (line) => line.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => { cx.stop_propagation(); cx.open_url(check.url); }))
          .child(icon(look.icon, 13, t[look.tone])).child(label(check.name));
      })))
      .when(detail?.mergeable === "conflicts", (list) => list.child(note("En conflit avec sa base.", t.error)))
      .child(h_flex().px(8).pt(4).gap(6).flex_wrap()
        .when(failed.length > 0, (line) => line.child(ask("fix-checks", "Corriger les checks", "wrench", () => fixAllPrompt(detail, [], failed))))
        .when(detail?.mergeable === "conflicts", (line) => line.child(ask("fix-conflicts", "Résoudre les conflits", "git-merge", () => conflictsPrompt(detail))))
        .when(detail?.actions.includes("merge") === true, (line) => line.child(button("merge-pull", "Fusionner…", "outline", t, (cx) => card.merge(cx), { icon: "git-merge", height: 24, hint: detail?.blockedBy ?? "Demande comment, puis fusionne" })))
        .child(button("open-pull", "Ouvrir", "ghost", t, () => openPullRequest({ project: card.host.thread().summary.project, ...pullRequest }), { icon: "maximize-2", height: 24 })))));
}

function changes({ card, git, t }) {
  if (!git || git.status.files.length === 0) return null;
  const { files, added, removed } = git.status;
  const open = card.expanded.has("changes");
  return v_flex()
    .child(blockRow("changes", "file-diff", plural(files.length, "fichier non commité", "fichiers non commités"), t, (cx) => (card.host.openDiff ? card.host.openDiff(cx) : card.flip("changes", cx))).when(added + removed > 0, (line) => line.child(diffStat(added, removed, t))))
    .when(open, (el) => el.child(v_flex().id("changed-files").max_h(180).overflow_y_scroll().children(files.map((file, index) => h_flex().id(`changed-${index}`).h(24).pl(36).pr(10).gap(8).items_center().text_size(TEXT.note).text_color(t.muted).tooltip(file.path)
      .child(div().flex_1().min_w(0).truncate().child(baseName(file.path))).child(div().flex_none().text_color(file.state.includes("D") ? t.removed : /[A?]/.test(file.state) ? t.added : t.info).child(file.state.trim() || "M"))))));
}

/** The next step of the branch, as one row; a commit and a pull request open their dialog. */
function gitActions({ card, git, t }) {
  if (!git) return null;
  const action = nextGitAction(git.status, git.pullRequest);
  if (!action) return blockRow("git-clean", "check-check", "Tout est envoyé", t);
  const run = action.id === "push" ? (cx) => card.push(cx) : (cx) => card.host.openDialog(action.id, cx);
  return row("git-action", t, card.isPushing ? null : run).child(card.isPushing ? spinner(16, t.info) : icon(action.icon, 16, t.muted)).child(label(action.label));
}

/** One state per repository of a folder that holds several; else where the project's own is hosted. */
function repositories({ card, shell, detail, t }) {
  if (card.repositories.length > 0) {
    return v_flex().children(card.repositories.map(({ path, status }) => row(`repository-${path}`, t).tooltip(status ? `${path} · ${status.branch ?? "sans branche"}` : `${path} : git ne répond pas`).child(icon("folder-git-2", 16, t.muted)).child(label(path))
      .when(Boolean(status) && status.ahead > 0, (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(`↑${status.ahead}`)))
      .when(Boolean(status) && status.files.length > 0, (el) => el.child(diffStat(status.added, status.removed, t)))
      .when(Boolean(status) && status.files.length === 0, (el) => el.child(icon("check", 13, t.success)))));
  }
  const repository = shell.projects.find((one) => one.id === detail.summary.project)?.repository;
  if (!repository) return null;
  return row("repository", t, (cx) => cx.open_url(repository.url)).tooltip(repository.url).child(icon("book-open", 16, t.muted)).child(label(`${repository.owner}/${repository.name}`)).child(icon("external-link", 13, t.faint));
}

function servers({ card, detail, t }) {
  const list = card.engine.topic(`servers:${detail.summary.folder}`)?.servers ?? [];
  if (list.length === 0) return null;
  return section("servers", "Serveurs", t, { rule: false }).children(list.map((server) => row(`server-${server.port}`, t, (cx) => cx.open_url(server.url)).tooltip(server.url)
    .child(icon("server", 16, t.success)).child(label(`localhost:${server.port}`)).child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(server.program))
    .child(iconButton(`stop-server-${server.port}`, "square", "Arrêter le serveur", t, (cx) => card.engine.act(cx, "machine.stopServer", { pid: server.pid, port: server.port }), { size: 22, glyph: 11 }))));
}

function automations({ card, detail, now, t }) {
  const { own, others } = automationsOf(card.engine.topic("schedule")?.tasks ?? [], detail.summary);
  if (own.length + others.length === 0) return null;
  const line = (task) => blockRow(`task-${task.id}`, "calendar-clock", task.title, t, () => openPage("schedule")).when(task.nextRunAt !== null, (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.muted).child(`dans ${until(task.nextRunAt, now)}`)));
  const open = card.expanded.has("automations") || own.length === 0;
  return section("automations", own.length > 0 ? "Tâches planifiées de ce thread" : "Tâches planifiées du projet", t, { rule: false, right: own.length > 0 && others.length > 0 ? expander(card, "automations", `${others.length} autre${others.length > 1 ? "s" : ""} du projet`, t) : null })
    .children(own.map(line)).children(open ? others.slice(0, LIST_MAX).map(line) : []);
}

function lineage({ card, shell, detail, now, t }) {
  const { parent, children } = relationships(shell.threads, detail.summary);
  const { subagents } = detail;
  const [side, forks] = [children.filter(({ id }) => isSideChat(id)), children.filter(({ id }) => !isSideChat(id))];
  if (!parent && children.length === 0 && subagents.length === 0) return null;
  const running = subagents.filter((one) => one.state === "running");
  const shown = card.expanded.has("subagents") ? subagents : running;
  const go = (thread) => () => openThread(thread.id);
  const threadLine = (thread, glyph) => row(`related-${thread.id}`, t, go(thread)).child(icon(glyph, 16, t.muted)).child(label(thread.title)).when(statusMark(thread) !== null, (el) => el.child(stateLabel(thread, t, now)));
  return v_flex()
    .when(subagents.length > 0, (el) => el.child(section("subagents", "Sous-agents", t, { rule: false, right: expander(card, "subagents", `${running.length} en cours sur ${subagents.length}`, t) })
      .children(shown.map((one) => v_flex().id(`subagent-${one.id}`).px(10).py(4).gap(2).rounded(RADIUS.lg).tooltip(`${one.description} (clic : sa conversation)`).cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => openSubagent(one.id))
        .child(h_flex().gap(8).items_center().text_size(TEXT.row)
          .child(one.state === "running" ? spinner(14, t.info) : icon(one.state === "failed" ? "circle-x" : "circle-check", 14, one.state === "failed" ? t.error : t.success)).child(label(one.description || one.name))
          .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(duration((one.endedAt ? Date.parse(one.endedAt) : now) - Date.parse(one.startedAt))))
          .when(one.state === "running", (line) => line.child(iconButton(`stop-subagent-${one.id}`, "square", "Arrêter ce sous-agent", t, (cx) => card.engine.act(cx, "thread.stopSubagent", { id: detail.summary.id, subagent: one.id }), { size: 22, glyph: 11 }))))
        .child(div().pl(22).truncate().text_size(TEXT.note).text_color(t.faint).child(one.lastActivity || `${plural(one.toolUses, "outil")} · ${tokenCount(one.tokens)} jetons`))))))
    .when(side.length > 0, (el) => el.child(section("side-chats", "Discussions annexes", t, { rule: subagents.length > 0 }).children(side.slice(0, LIST_MAX).map((thread) => threadLine(thread, "message-circle")))))
    .when(parent !== null || forks.length > 0, (el) => el.child(section("lineage", "Lignée", t, { rule: subagents.length + side.length > 0 })
      .when(parent !== null, (list) => list.child(threadLine(parent, "corner-down-right")))
      .children(forks.slice(0, LIST_MAX).map((thread) => threadLine(thread, "git-fork")))));
}

function tasks({ card, detail, t }) {
  if (detail.tasks.length === 0) return null;
  const done = detail.tasks.filter((task) => task.state === "done").length;
  const current = detail.tasks.find((task) => task.state === "running") ?? detail.tasks.find((task) => task.state === "pending");
  const shown = card.expanded.has("tasks") ? detail.tasks : current ? [current] : [];
  const looks = { done: ["check", t.success, withAlpha(t.muted, 0.7)], running: ["circle-dot", t.primary, t.foreground], pending: ["circle", withAlpha(t.muted, 0.5), t.muted] };
  return section("tasks", "Tâches", t, { rule: false, right: expander(card, "tasks", `${done}/${detail.tasks.length}`, t) })
    .child(v_flex().id("task-list").max_h(200).overflow_y_scroll().text_size(TEXT.note)
      .when(shown.length === 0, (el) => el.child(div().px(10).py(4).text_color(t.muted).child("Tout est fait")))
      .children(shown.map((task) => {
        const [glyph, tint, ink] = looks[task.state];
        return h_flex().px(10).py(4).gap(8).items_start().child(icon(glyph, 14, tint).mt(1)).child(div().flex_1().min_w(0).whitespace_normal().text_color(ink).child(task.text));
      })));
}

function usage({ shell, detail, now, t }) {
  const project = shell.projects.find((one) => one.id === detail.summary.project);
  const account = shell.accounts.find((one) => one.configDir === project?.configDir);
  if (!account || account.windows.length === 0) return null;
  return section("usage", "Limites d'usage", t, { rule: false, right: div().text_size(TEXT.small).text_color(t.faint).child([account.name, account.plan].filter(Boolean).join(" · ")) })
    .children(account.windows.map((limit) => ({ limit, state: limitState(limit, now) })).map(({ limit, state }) => meterRow(`limit-${limit.id}`, limit.label, limit.usedPercent, `${Math.round(limit.usedPercent)} %`, t, {
      tone: usageTone(limit.usedPercent) ?? (state.pace === "fast" ? "warning" : null), tick: state.elapsed,
      hint: [PACE_WORDS[state.pace] ?? null, `${limit.label} : ${Math.round(limit.usedPercent)} % utilisés`, limit.resetsAt ? `remise à zéro dans ${until(limit.resetsAt, now)}` : null, account.email].filter(Boolean).join(" · "),
    })));
}

const PACE_WORDS = { fast: "Plus vite que le temps qui passe : elle finira avant sa remise à zéro", even: "Au rythme du temps", slow: "De la marge" };

function contextWindow({ card, detail, t }) {
  const { context, totals } = detail;
  const cached = cacheShare(totals);
  if (!context) return null;
  const open = card.expanded.has("context");
  const tick = context.autoCompactAt ? (context.autoCompactAt / context.maxTokens) * 100 : null;
  return section("context", "Fenêtre de contexte", t, { rule: false, right: expander(card, "context", `${Math.round(context.percent)} %`, t) })
    .child(meterRow("context-total", "Contexte", context.percent, `${tokenCount(context.usedTokens)} / ${tokenCount(context.maxTokens)}`, t, { tone: usageTone(context.percent), tick, hint: context.autoCompactAt ? `Compaction automatique à ${tokenCount(context.autoCompactAt)} jetons` : null }))
    .when(open, (el) => el.children(contextParts(context).map((part, index) => h_flex().h(22).px(10).gap(8).items_center().text_size(TEXT.note).when(part.kind !== "used", (line) => line.opacity(0.6))
      .child(div().size(7).flex_none().rounded(2).bg(partColor(part, index, t)))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(part.name))
      .child(div().flex_none().text_color(withAlpha(t.foreground, 0.8)).child(tokenCount(part.tokens)))
      .child(div().w(38).flex_none().text_right().text_color(t.faint).child(`${part.percent < 10 ? part.percent.toFixed(1).replace(".", ",") : Math.round(part.percent)} %`))))
      .when(cached !== null, (list) => list.child(factRow("context-cache", "Cache", `${cached} % des jetons lus venaient du cache`, t).tooltip(`${tokenCount(totals.cacheReadTokens)} relus du cache, ${tokenCount(totals.inputTokens)} lus au plein tarif, ${tokenCount(totals.outputTokens)} écrits`)))
      .child(h_flex().pt(4).px(6).justify_end().child(button("compact", "Compacter maintenant", "ghost", t, (cx) => card.engine.act(cx, "thread.compact", { id: detail.summary.id }), { icon: "minimize-2", height: 24 }))));
}

const partColor = (part, index, t) => (part.kind === "used" ? [t.primary, t.info, t.question, t.success, t.warning, t.error][index % 6] : withAlpha(t.muted, 0.5));

const usageWords = ({ totals }) => [totals.costUsd === null ? "prix inconnu" : dollars(totals.costUsd), `${tokenCount(totals.totalTokens)} jetons`].join(" · ");

function session({ card, shell, detail, t }) {
  const { summary, totals, mcpServers } = detail;
  const open = card.expanded.has(SESSION);
  const broken = mcpServers.filter((server) => server.status !== "connected");
  return section("session", "Session", t, { rule: false, right: expander(card, SESSION, totals.costUsd > 0 ? dollars(totals.costUsd) : plural(totals.turns, "tour"), t) })
    .child(factRow("session-model", "Modèle", modelName(summary.model, shell.models), t))
    .when(open, (el) => el
      .when(card.usage !== null, (list) => list.child(factRow("session-usage", "Au total", usageWords(card.usage), t).tooltip("Depuis le début du thread, sous-agents compris, au tarif de l'API")))
      .child(factRow("session-turns", "Tours", `${totals.turns} · ${duration(totals.durationMs)}`, t))
      .child(factRow("session-tokens", "Jetons", `${tokenCount(totals.inputTokens)} lus, ${tokenCount(totals.outputTokens)} écrits`, t))
      .child(factRow("session-cache", "Cache", `${tokenCount(totals.cacheReadTokens)} relus`, t))
      .child(factRow("session-id", "Identifiant", summary.id, t))
      .when(mcpServers.length > 0, (list) => list.child(h_flex().px(10).pt(6).gap(4).flex_wrap().children(mcpServers.map((server) => badge(server.name, server.status === "connected" ? t.success : t.warning))))))
    .when(!open && broken.length > 0, (el) => el.child(h_flex().h(24).px(10).gap(6).items_center().text_size(TEXT.note).text_color(t.warning).child(icon("plug", 13)).child(label(`MCP à vérifier : ${broken.map((server) => server.name).join(", ")}`))));
}

function machineLoad({ card, t }) {
  const load = card.engine.topic("machine");
  if (!load) return null;
  const gigabytes = (bytes) => `${Math.round(bytes / 1e9)} Go`;
  const memory = (load.memory.usedBytes / load.memory.totalBytes) * 100;
  const disk = (load.disk.usedBytes / load.disk.totalBytes) * 100;
  return section("machine", "Machine", t, { rule: false, right: countLabel(plural(load.cpu.cores, "cœur"), t) })
    .child(meterRow("load-cpu", "Processeur", load.cpu.usedPercent, `${Math.round(load.cpu.usedPercent)} %`, t, { tone: PRESSURE_TONES[load.cpu.level] }))
    .child(meterRow("load-memory", "Mémoire", memory, `${Math.round(memory)} %`, t, { tone: PRESSURE_TONES[load.memory.level], hint: `${gigabytes(load.memory.usedBytes)} sur ${gigabytes(load.memory.totalBytes)}` }))
    .child(meterRow("load-disk", "Disque", disk, `${Math.round(disk)} %`, t, { tone: PRESSURE_TONES[load.disk.level], hint: `${gigabytes(load.disk.freeBytes)} libres` }));
}

/** The shells and monitors of the thread, the running ones first; the others once unfolded. */
function backgroundWork({ card, detail, now, t }) {
  const works = detail.background ?? [];
  if (works.length === 0) return null;
  const running = works.filter(({ state }) => state === "running");
  const over = card.expanded.has("background") ? works.filter(({ state }) => state !== "running").reverse() : [];
  return section("background", "Travail de fond", t, { rule: false, right: expander(card, "background", `${running.length} en cours sur ${works.length}`, t) })
    .children([...running, ...over].map((work) => card.host.background().line(detail.summary.id, work, now, t)));
}

export const DETAILS_RENDERERS = {
  environment, workspace, openIn, scripts, branch, changes, git: gitActions, repositories, servers, automations,
  relationships: lineage, background: backgroundWork, tasks, usage, context: contextWindow, session, machineLoad,
};

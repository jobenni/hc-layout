// One pull request beside the list: its header and actions, then its summary, its timeline and its code.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar } from "gpui-base";
import { notify } from "herdr";
import { currentPlace, goTo, openThread } from "../client-navigation.js";
import { badge, button, emptyState, iconButton, notice, segmented, skeletonLine } from "../ui/controls.js";
import { diffStat } from "../ui/diff.js";
import { duration, plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { codeBlock } from "../ui/markdown.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT, monoFont } from "../ui/tokens.js";
import { CodeTab } from "./pull-requests-code.js";
import { ConversationComposer } from "./pull-requests-compose.js";
import { confirmMerge, confirmOn } from "./pull-requests-dialogs.js";
import { CHECK_MARKS, REVIEWER_MARKS, STATE_MARKS, VERDICT_MARKS, checkoutCommand, checksSummary, conversation, failedChecks, primaryAction, sortedChecks, threadsOf } from "./pull-requests-model.js";
import { DESCRIPTION_LINES, SearchMenu, TextEditor, avatar, commentCard, editButton, factLine, foldedText, foldingSection, labelChip, markIcon, markWord, personLabel, personName, readable, since, startThread } from "./pull-requests-parts.js";
import { askPrompt, conflictsPrompt, explainPrompt, fixAllPrompt, fixCheckPrompt, fixCommentPrompt, fixThreadPrompt } from "./pull-requests-prompts.js";
import { openPullRequest } from "./pull-requests-open.js";
import { CommentActions } from "./pull-requests-reactions.js";
import { ForgeViewedFiles, ReviewDraft, ViewedFiles } from "./pull-requests-review.js";
import { reviewThreadCard } from "./pull-requests-threads.js";
import { canOpenSide, openSide } from "./side-open.js";
import { forgeTab } from "./side-tabs-model.js";

const TABS = [{ id: "summary", label: "Résumé" }, { id: "timeline", label: "Chronologie" }, { id: "code", label: "Code" }];
const CONVERSATIONS_SHOWN = 15;
const TIMELINE_SHOWN = 40;
const HEADER_LABELS_NEED = 620;

export class PullRequestDetail {
  constructor(engine, page) {
    this.engine = engine;
    this.page = page;
    this.target = null;
    this.busyThreads = new Set();
    this.threadHost = {
      get busy() { return this.owner.busyThreads; },
      get replyTo() { return this.owner.replyTo; },
      startReply: (thread, cx) => this.startReply(thread, cx),
      resolve: (thread, cx) => this.resolve(thread, cx),
      fix: (thread) => startThread(this.target.project, fixThreadPrompt(this.detail, thread)),
      openInCode: (thread, cx) => this.openInCode(thread, cx),
      get talk() { return this.owner.talk; },
      get forge() { return this.owner.detail?.host ?? "github"; },
      owner: this,
    };
    this.talk = new CommentActions({
      react: (comment, reaction, on) => this.write("forge.pull.react", { comment, reaction, on }),
      edit: (comment, body) => this.write("forge.pull.editComment", { comment, body }),
      redraw: (cx) => { this.code.redrawAll(cx); this.redraw(cx); },
    });
    this.composer = new ConversationComposer({
      canComment: () => this.detail?.can.comment === true,
      verdicts: () => this.detail?.can.verdicts ?? [],
      draft: () => this.draft ?? null,
      sendComment: (body) => this.write("forge.pull.comment", { body }),
      sendReview: async (verdict, cx) => {
        await this.write("forge.pull.review", this.draft.request(verdict, this.shownHead));
        this.draft.clear();
        this.code.redrawAll(cx);
      },
      openComment: (comment, cx) => this.openInCode(comment, cx),
      dropComment: (comment, cx) => this.code.dropComment(comment, cx),
      discard: (cx) => confirmOn(this.page, cx, { title: "Jeter ce brouillon de revue ?", description: "Le résumé et les commentaires en attente seront perdus.", verb: "Jeter", danger: true, confirm: async (cx) => { this.draft.clear(); this.composer.reset(); this.code.redrawAll(cx); } }),
    });
    this.code = new CodeTab(this);
    this.reviewerMenu = new SearchMenu({ placeholder: "Chercher une personne", asked: (text, cx) => this.askCandidates(text, cx), items: (query) => this.reviewerItems(query) });
    this.labelMenu = new SearchMenu({ placeholder: "Chercher une étiquette", asked: (_text, cx) => this.askCandidates("", cx), items: (query) => this.labelItems(query) });
  }

  // ── Reading ──

  /** `row` is what the list knows: shown while the rest is read. Null closes. */
  show(row, cx) {
    this.target = row === null ? null : { project: row.project, number: row.number };
    this.row = row;
    this.detail = null;
    this.activity = null;
    this.problem = null;
    this.activityProblem = null;
    this.shownHead = null;
    this.latestHead = null;
    this.tab = "summary";
    this.menu = null;
    this.editor = null;
    this.replyTo = null;
    this.pending = null;
    this.logs = new Map();
    this.open = new Set();
    this.folded = new Set();
    this.conversationsShown = CONVERSATIONS_SHOWN;
    this.timelineShown = TIMELINE_SHOWN;
    this.newestFirst = localStorage.getItem("timeline.order") === "newest";
    this.candidates = { people: [], labels: [] };
    this.code.reset();
    this.talk.reset();
    if (row === null) return;
    this.draft = new ReviewDraft(localStorage, row.url);
    this.viewed = new ViewedFiles(localStorage, row.url);
    if (row.host === "github") this.readViewed(cx);
    this.composer.reset();
    this.read(cx);
  }

  /** GitHub keeps which files were read, so the site and this app agree; until it answers, this Mac's own marks serve. */
  readViewed(cx) {
    const { target } = this;
    cx.spawn(async (cx) => {
      const answer = await this.engine.rpc("forge.pull.viewedFiles", { ...target }).catch(() => null);
      if (answer === null || target !== this.target) return;
      this.viewed = new ForgeViewedFiles(answer.files, (path, viewed) => this.engine.rpc("forge.pull.setViewed", { ...target, paths: [path], viewed }));
      this.code.redrawAll(cx);
      cx.notify();
    });
  }

  read(cx, { refresh = false } = {}) {
    const { target } = this;
    if (!target) return;
    this.reading = true;
    cx.notify();
    const stillHere = () => target === this.target;
    cx.spawn(async (cx) => {
      try {
        const detail = await this.engine.rpc("forge.pull", { ...target, refresh });
        if (!stillHere()) return;
        this.take(detail);
      } catch (error) {
        if (!stillHere()) return;
        this.problem = error.message;
      }
      this.reading = false;
      cx.notify();
    });
    cx.spawn(async (cx) => {
      try {
        const activity = await this.engine.rpc("forge.pull.activity", { ...target, refresh });
        if (!stillHere()) return;
        this.activity = activity;
        this.activityProblem = null;
        this.code.redrawAll(cx);
      } catch (error) {
        if (!stillHere()) return;
        this.activityProblem = error.message;
      }
      cx.notify();
    });
  }

  /** New commits do not replace what is being read: they wait for « Charger ». */
  take(detail) {
    this.detail = detail;
    this.problem = null;
    this.latestHead = detail.headSha;
    this.shownHead ??= detail.headSha;
  }

  loadNewCommits(cx) {
    this.shownHead = this.latestHead;
    this.read(cx, { refresh: true });
    if (this.code.diff !== null) this.code.read(cx, { refresh: true });
    cx.notify();
  }

  changed(cx) { this.read(cx); }

  refresh(cx) {
    if (!this.target) return;
    this.read(cx, { refresh: true });
    if (this.code.diff !== null && this.shownHead === this.latestHead) this.code.read(cx, { refresh: true });
  }

  /** Also from a file of the diff, a view of its own whose cx only redraws that file. */
  redraw(cx) { cx.spawn((cx) => cx.notify(), { owner: this.engine.owner }); }

  // ── Writing ──

  /** One write; the topic « forge » then makes the page read again. */
  write(method, params) {
    return this.engine.rpc(method, { ...this.target, ...params });
  }

  /** From a click without a confirmation: `name` marks the button at work. */
  act(cx, name, method, params, done) {
    if (this.pending) return;
    this.pending = name;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.write(method, params);
        notify({ title: done, level: "success", timeout: 2500 });
      } catch (error) {
        notify({ title: "La forge a refusé", body: error.message, level: "error" });
      }
      this.pending = null;
      cx.notify();
    });
  }

  merge(cx, automatic) {
    confirmMerge(this.page, cx, { pull: this.detail, automatic, merge: async (choice) => {
      await this.write("forge.pull.act", { action: automatic ? "auto-merge" : "merge", ...choice, expectedHead: this.shownHead });
      notify({ title: automatic ? "Fusion automatique activée" : `#${this.target.number} fusionnée`, level: "success", timeout: 3000 });
    } });
  }

  closePull(cx) {
    confirmOn(this.page, cx, { title: `Fermer #${this.detail.number} sans la fusionner ?`, description: this.detail.title, verb: "Fermer la pull request", danger: true, confirm: async () => {
      await this.write("forge.pull.act", { action: "close" });
      notify({ title: `#${this.target.number} fermée`, level: "success", timeout: 3000 });
    } });
  }

  deleteBranch(cx) {
    confirmOn(this.page, cx, { title: `Supprimer la branche « ${this.detail.headBranch} » ?`, description: "Elle quitte la forge. Une branche ou un worktree sur ce Mac reste.", verb: "Supprimer la branche", danger: true, confirm: async () => {
      await this.write("forge.pull.deleteBranch", {});
      notify({ title: "Branche supprimée", level: "success", timeout: 2500 });
    } });
  }

  revert(cx) {
    confirmOn(this.page, cx, { title: `Annuler #${this.detail.number} ?`, description: "Une nouvelle pull request s'ouvre, qui défait celle-ci. Rien ne change avant sa fusion.", verb: "Ouvrir la pull request inverse", confirm: async (cx) => {
      const { number, url } = await this.write("forge.pull.revert", {});
      const { project, repository, host } = this.detail;
      openPullRequest({ project, repository, host, number, url, title: `Annuler « ${this.detail.title} »` });
      cx.notify();
    } });
  }

  startReply(thread, cx) {
    const editor = new TextEditor({ placeholder: "Répondre", rows: 3, saveLabel: "Répondre", save: (body) => this.write("forge.pull.reply", { thread: thread.id, body }), close: (cx) => { this.replyTo = null; this.redrawThread(thread, cx); } });
    this.replyTo = { thread: thread.id, editor };
    cx.timer.after(30, () => editor.field.focus());
    this.redrawThread(thread, cx);
  }

  resolve(thread, cx) {
    if (this.busyThreads.has(thread.id)) return;
    this.busyThreads.add(thread.id);
    this.redrawThread(thread, cx);
    cx.spawn(async (cx) => {
      try {
        await this.write("forge.pull.resolve", { thread: thread.id, resolved: !thread.resolved });
      } catch (error) {
        notify({ title: "La conversation n'a pas changé", body: error.message, level: "error" });
      }
      this.busyThreads.delete(thread.id);
      this.redrawThread(thread, cx);
    });
  }

  /** A thread shows in the summary and in its file. */
  redrawThread(thread, cx) {
    if (thread.path !== null) this.code.redraw(thread.path, cx);
    this.redraw(cx);
  }

  edit(name, value, params, cx) {
    this.editor = { name, text: new TextEditor({ value, rows: 8, tallest: 24, mayBeEmpty: true, save: (text) => this.write("forge.pull.edit", params(text)), close: () => { this.editor = null; } }) };
    cx.timer.after(30, () => this.editor?.text.field.focus());
    cx.notify();
  }

  editTitle(cx) {
    const field = InputState.new({ value: this.detail.title });
    const finish = (cx, keeps) => {
      if (this.editor?.field !== field) return;
      this.editor = null;
      const title = field.value().trim();
      if (keeps && title && title !== this.detail.title) this.act(cx, "title", "forge.pull.edit", { title }, "Titre modifié");
      cx.notify();
    };
    field.on("submit", (_event, cx) => finish(cx, true));
    this.editor = { name: "title", field, finish };
    cx.timer.after(30, () => field.focus());
    cx.notify();
  }

  askCandidates(text, cx) {
    const { target } = this;
    cx.spawn(async (cx) => {
      try {
        const candidates = await this.engine.rpc("forge.candidates", { project: target.project, ...(text ? { text } : {}) });
        if (target === this.target) this.candidates = candidates;
      } catch (error) {
        notify({ title: "La forge n'a pas donné la liste", body: error.message, level: "warning" });
      }
      cx.notify();
    });
  }

  reviewerItems(query) {
    const { reviewers, author } = this.detail;
    const asked = new Set(reviewers.map(({ id }) => id));
    const people = [...new Map([...reviewers, ...this.candidates.people].map((person) => [person.id, person])).values()];
    return people.filter((person) => person.id !== author?.id && `${person.name} ${person.login}`.toLowerCase().includes(query)).slice(0, 40).map((person) => ({
      label: personName(person), detail: person.login !== personName(person) ? person.login : null, checked: asked.has(person.id), icon: person.kind === "team" ? "users" : null,
      run: (cx) => this.act(cx, "reviewers", "forge.pull.reviewers", asked.has(person.id) ? { remove: [person.id] } : { add: [person.id] }, asked.has(person.id) ? "Relecteur retiré" : "Relecture demandée"),
    }));
  }

  labelItems(query) {
    const on = new Set(this.detail.labels.map(({ name }) => name));
    const names = [...new Set([...on, ...this.candidates.labels.map(({ name }) => name)])];
    return names.filter((name) => name.toLowerCase().includes(query)).slice(0, 60).map((name) => ({ label: name, icon: "tag", checked: on.has(name),
      run: (cx) => this.act(cx, "labels", "forge.pull.labels", on.has(name) ? { remove: [name] } : { add: [name] }, on.has(name) ? "Étiquette retirée" : "Étiquette ajoutée") }));
  }

  openInCode(place, cx) {
    this.pickTab("code", cx);
    this.code.reveal(place.path, cx, place);
  }

  pickTab(tab, cx) {
    this.tab = tab;
    if (tab === "code" && this.code.diff === null) this.code.read(cx);
    cx.notify();
  }

  flip(set) {
    return (id, cx) => { if (!set.delete(id)) set.add(id); cx.notify(); };
  }

  readLog(check, cx) {
    if (this.logs.has(check.id)) { this.logs.delete(check.id); return cx.notify(); }
    const { target } = this;
    this.logs.set(check.id, { state: "reading" });
    cx.notify();
    cx.spawn(async (cx) => {
      let log;
      try {
        log = { state: "read", ...await this.engine.rpc("forge.pull.checkLog", { ...target, check: check.id }) };
      } catch (error) {
        log = { state: "failed", message: error.message };
      }
      if (target === this.target && this.logs.has(check.id)) this.logs.set(check.id, log);
      cx.notify();
    });
  }

  // ── Drawing ──

  render(t, width) {
    if (!this.target) return div();
    const pull = this.detail ?? this.row;
    return v_flex().size_full().relative()
      .child(this.header(pull, t, width))
      .child(div().flex_1().min_h(0).w_full().relative().child(this.body(t, width)))
      .when(this.detail !== null, (el) => el.child(this.composer.render(t)));
  }

  body(t, width) {
    if (this.detail === null) {
      return this.problem !== null ? emptyState("pull-problem", "circle-alert", "Cette pull request ne se lit pas", this.problem, t, { action: button("pull-retry", "Réessayer", "outline", t, (cx) => { this.problem = null; this.read(cx, { refresh: true }); }) })
        : v_flex().size_full().p(16).gap(16).children([180, 260, 420, 380, 460, 300].map((size) => skeletonLine(Math.min(size, width - 40), t, 12)));
    }
    if (this.tab === "code") return this.code.render(t, width);
    const id = `pull-${this.tab}`;
    return div().size_full().relative()
      .child(v_flex().id(id).absolute().inset_0().overflow_y_scroll().child(this.tab === "timeline" ? this.timeline(t) : this.summary(t)).child(div().h(80).w_full().flex_none()))
      .child(Scrollbar.vertical(id).absolute().inset_0());
  }

  header(pull, t, width) {
    const mark = STATE_MARKS[pull.state];
    const roomy = width >= HEADER_LABELS_NEED;
    const now = Date.now();
    const { detail } = this;
    const hasNewCommits = detail !== null && this.shownHead !== this.latestHead;
    return v_flex().w_full().flex_none().border_b_1().border_color(t.border)
      .child(h_flex().h(TOPBAR_HEIGHT).w_full().pl(16).pr(10).gap(6).items_center()
        .child(h_flex().flex_1().min_w(0).gap(6).items_center().text_size(TEXT.note)
          .child(div().min_w(0).truncate().text_color(t.muted).font_medium().child(pull.repository))
          .child(h_flex().id("pull-number").flex_none().gap(3).items_center().font_medium().text_color(t[mark.tone]).cursor_pointer().hover((s) => s.opacity(0.75)).tooltip("Ouvrir sur la forge").on_click((_event, cx) => cx.open_url(pull.url)).child(`#${pull.number}`).child(icon("external-link", 11))))
        .when(detail !== null, (el) => el.children(this.actions(t, roomy)))
        .when(Boolean(this.page.openInPage), (el) => el.child(iconButton("pull-in-page", "maximize-2", "Ouvrir dans la page des pull requests", t, (cx) => this.page.openInPage(cx), { glyph: 14 })))
        .child(iconButton("pull-close", "x", "Fermer ce volet", t, (cx) => this.page.select(null, cx))))
      .child(v_flex().px(16).pb(12).gap(10)
        .child(this.title(pull, t))
        .child(h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted)
          .child(markWord(mark, t)).child(div().min_w(0).child(personLabel(pull.author, t))).child(div().flex_none().child(`modifiée ${since(pull.updatedAt, now)}`)).child(div().flex_1())
          .when(roomy, (el) => el.child(this.copyable("pull-checkout", checkoutCommand(pull), "Copier la commande", t))))
        .child(h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted)
          .child(this.baseBranch(pull, t)).child(icon("arrow-left", 13)).child(div().min_w(0).child(pull.headBranch ? this.copyable("pull-head", pull.headBranch, "Copier le nom de la branche", t) : "…")).child(div().flex_1())
          .when(pull.files !== null, (el) => el.child(h_flex().flex_none().gap(5).items_center().child(icon("file-diff", 13)).child(plural(pull.files, "fichier"))))
          .when(pull.added !== null, (el) => el.child(diffStat(pull.added, pull.removed, t)))))
      .when(hasNewCommits, (el) => el.child(div().px(16).pb(10).child(notice("pull-new-commits", `De nouveaux commits sont arrivés. Une fusion ou une revue porte encore sur ${this.shownHead.slice(0, 7)}.`, "warning", t, { action: button("pull-load", "Charger", "outline", t, (cx) => this.loadNewCommits(cx), { height: 24 }) }))))
      .when(this.problem !== null && detail !== null, (el) => el.child(div().px(16).pb(10).child(notice("pull-stale", this.problem, "warning", t))))
      .when(detail !== null, (el) => el.child(this.tabBar(t)));
  }

  title(pull, t) {
    if (this.editor?.name === "title") {
      const { field, finish } = this.editor;
      return h_flex().gap(8).items_center().child(div().flex_1().h(32).px(10).flex().items_center().rounded(RADIUS.lg).border_1().border_color(t.primary).text_size(TEXT.body).child(div().w_full().child(Input.new(field))))
        .child(button("title-save", "Enregistrer", "primary", t, (cx) => finish(cx, true))).child(button("title-cancel", "Annuler", "ghost", t, (cx) => finish(cx, false)));
    }
    return h_flex().gap(6).items_start().child(div().flex_1().min_w(0).whitespace_normal().text_size(17).line_height("24px").font_semibold().child(pull.title))
      .when(this.detail?.can.edit === true, (el) => el.child(editButton("title-edit", "Modifier le titre", t, (cx) => this.editTitle(cx))));
  }

  copyable(id, text, hint, t) {
    return h_flex().id(id).min_w(0).max_w(300).px(5).py(1).gap(5).items_center().rounded(RADIUS.sm).font_family(monoFont()).text_size(TEXT.small).cursor_pointer().tooltip(`${hint} : ${text}`).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => { cx.write_to_clipboard(text); notify({ title: "Copié", body: text, level: "success", timeout: 1500 }); }).child(div().min_w(0).truncate().child(text)).child(icon("copy", 11));
  }

  /** The base branch; when the head can follow it, a menu to bring it up to date. */
  baseBranch(pull, t) {
    const name = div().id("pull-base-name").flex_none().max_w(200).truncate().tooltip(pull.baseBranch).font_family(monoFont()).text_size(TEXT.small).child(pull.baseBranch);
    if (!this.detail?.actions.includes("update-branch")) return name;
    const close = (cx) => { this.menu = null; cx.notify(); };
    const update = (method, label) => ({ label, icon: method === "merge" ? "git-merge" : "git-branch", run: (cx) => this.act(cx, "update-branch", "forge.pull.act", { action: "update-branch", method, expectedHead: this.shownHead }, "Branche mise à jour") });
    const trigger = h_flex().id("pull-base").px(5).py(1).gap(4).items_center().rounded(RADIUS.sm).cursor_pointer().text_color(t.warning).tooltip("La base a avancé : mettre la branche à jour").hover((s) => s.bg(t.hover)).on_click((_event, cx) => { this.menu = "base"; cx.notify(); }).child(name).child(icon("chevron-down", 11));
    return popover("pull-base-menu", trigger, this.menu === "base" ? menuSurface("pull-base-list", t, [{ title: "Mettre la branche à jour" }, update("merge", "En fusionnant la base"), update("rebase", "En rebasant sur la base")], close, { width: 240 }) : null, close);
  }

  /** The stack, one prominent action, and the rest in a menu. */
  actions(t, roomy) {
    const { detail } = this;
    const isBusy = this.pending !== null;
    const label = (text) => (roomy ? text : "");
    const main = {
      conflicts: () => button("pull-conflicts", label("Résoudre les conflits"), "danger", t, () => startThread(this.target.project, conflictsPrompt(detail)), { icon: "triangle-alert", hint: "Résoudre les conflits dans un thread" }),
      ready: () => button("pull-ready", label("Prête à relire"), "primary", t, (cx) => this.act(cx, "ready", "forge.pull.act", { action: "ready" }, "Prête à relire"), { icon: "git-pull-request", disabled: isBusy, hint: "Sortir du brouillon" }),
      merge: () => button("pull-merge", label("Fusionner"), "primary", t, (cx) => this.merge(cx, false), { icon: "git-merge", disabled: isBusy, hint: detail.blockedBy ?? "Fusionner…" }),
      "auto-merge": () => button("pull-auto", label("Fusion auto"), "primary", t, (cx) => this.merge(cx, true), { icon: "git-merge", disabled: isBusy, hint: detail.blockedBy ?? "Fusionner dès que tout est prêt" }),
    }[primaryAction(detail)];
    const close = (cx) => { this.menu = null; cx.notify(); };
    return [
      ...(detail.stackLayers ? [this.stack(t, close)] : []),
      ...(detail.autoMerge ? [badge("Fusion auto activée", t.info, { icon: "git-merge" })] : []),
      ...(main ? [main()] : []),
      popover("pull-menu", iconButton("pull-more", "ellipsis", "Autres actions", t, (cx) => { this.menu = this.menu === "more" ? null : "more"; cx.notify(); }, { on: this.menu === "more" }), this.menu === "more" ? menuSurface("pull-menu-list", t, this.menuItems(), close, { width: 290, tallest: 560 }) : null, close, { corner: "top_right" }),
    ];
  }

  menuItems() {
    const { detail, activity } = this;
    const { project } = this.target;
    const can = (action) => detail.actions.includes(action);
    const direct = (action, label, glyph, done) => (can(action) ? { label, icon: glyph, run: (cx) => this.act(cx, action, "forge.pull.act", { action }, done) } : null);
    const failed = failedChecks(detail.checkRuns);
    const openThreads = (activity?.threads ?? []).filter((thread) => !thread.resolved);
    const linked = threadsOf(detail, this.engine.shell?.threads ?? []);
    const state = [
      direct("ready", "Marquer prête à relire", "git-pull-request", "Prête à relire"), direct("draft", "Repasser en brouillon", "git-pull-request-draft", "Repassée en brouillon"),
      can("merge") ? { label: "Fusionner maintenant…", icon: "git-merge", run: (cx) => this.merge(cx, false) } : null,
      can("auto-merge") ? { label: "Fusionner dès que possible…", icon: "timer", run: (cx) => this.merge(cx, true) } : null,
      direct("cancel-auto-merge", "Annuler la fusion automatique", "x", "Fusion automatique annulée"), direct("reopen", "Rouvrir", "rotate-ccw", "Pull request rouverte"),
      detail.queue === "open" && detail.state === "open" ? { label: "Mettre dans la file de fusion", icon: "list-checks", run: (cx) => this.act(cx, "queue", "forge.pull.queue", { on: true, expectedHead: this.shownHead }, "Dans la file de fusion") } : null,
      detail.queue === "waiting" ? { label: "Retirer de la file de fusion", icon: "x", run: (cx) => this.act(cx, "queue", "forge.pull.queue", { on: false }, "Retirée de la file") } : null,
      detail.canDeleteBranch ? { label: "Supprimer la branche…", icon: "trash-2", danger: true, run: (cx) => this.deleteBranch(cx) } : null,
      detail.state === "merged" && detail.host === "github" ? { label: "Annuler cette fusion…", icon: "undo-2", run: (cx) => this.revert(cx) } : null,
      can("close") ? { label: "Fermer sans fusionner…", icon: "git-pull-request-closed", danger: true, run: (cx) => this.closePull(cx) } : null,
    ].filter(Boolean);
    return [
      { title: "Avec Claude" },
      failed.length + openThreads.length > 0 ? { label: "Corriger ce qui bloque dans un thread", icon: "hammer", detail: [failed.length ? plural(failed.length, "check") : null, openThreads.length ? plural(openThreads.length, "conversation") : null].filter(Boolean).join(", "), run: () => startThread(project, fixAllPrompt(detail, activity?.threads ?? [], failed)) } : null,
      ...(["open", "draft"].includes(detail.state) ? [{ label: "Travailler sur sa branche", detail: "Un thread dans un worktree à part", icon: "folder-git-2", run: () => goTo({ kind: "new", project, pull: { number: detail.number, title: detail.title } }) }] : []),
      { label: "Poser une question", icon: "message-circle", run: () => startThread(project, askPrompt(detail)) },
      { label: "Expliquer cette pull request", icon: "book-open", run: () => startThread(project, explainPrompt(detail)) },
      ...(linked.length ? [{ title: "Threads sur cette branche" }, ...linked.slice(0, 6).map((thread) => ({ label: thread.title, icon: "message-square", run: () => openThread(thread.id) })), ...this.watchItems(linked)] : []),
      ...(state.length ? ["separator", ...state] : []),
      "separator",
      { label: "Ouvrir sur la forge", icon: "external-link", run: (cx) => cx.open_url(detail.url) },
      canOpenSide() && !this.page.openInPage && currentPlace().kind === "thread" ? { label: "Garder à côté du fil", icon: "panel-right", run: () => openSide(forgeTab("pull", detail)) } : null,
      { label: "Copier le lien", icon: "link", run: (cx) => cx.write_to_clipboard(detail.url) },
      { label: "Copier la commande de récupération", icon: "terminal", run: (cx) => cx.write_to_clipboard(checkoutCommand(detail)) },
      { label: "Actualiser", icon: "refresh-cw", run: (cx) => this.refresh(cx) },
    ];
  }

  /** Whether one of the threads of this branch goes on by itself when something happens here. */
  watchItems(threads) {
    const { number, state } = this.detail;
    const watching = threads.find(({ watch }) => watch?.number === number);
    if (watching) return [{ label: "Ne plus surveiller", detail: `« ${watching.title} » la surveille`, icon: "eye-off", run: (cx) => this.engine.act(cx, "thread.watch", { id: watching.id, on: false }) }];
    if (!["open", "draft"].includes(state)) return [];
    return [{ label: "Surveiller", detail: `« ${threads[0].title} » repart seul sur un check en échec, un commentaire ou un conflit`, icon: "eye", run: (cx) => this.engine.act(cx, "thread.watch", { id: threads[0].id, on: true, number }) }];
  }

  stack(t, close) {
    const layers = this.detail.stackLayers;
    const at = layers.findIndex((layer) => layer.current) + 1;
    const items = [{ title: `Pile vers « ${this.detail.baseBranch} », la base en bas` }, ...layers.toReversed().map((layer) => ({ label: layer.title, detail: `#${layer.number} · ${layer.headBranch}`, icon: STATE_MARKS[layer.state].icon, checked: layer.current, disabled: layer.current, run: (cx) => this.openLayer(layer, cx) }))];
    return popover("pull-stack-menu", button("pull-stack", `${at}/${layers.length}`, "ghost", t, (cx) => { this.menu = this.menu === "stack" ? null : "stack"; cx.notify(); }, { icon: "layers", hint: "Cette pull request fait partie d'une pile" }), this.menu === "stack" ? menuSurface("pull-stack-list", t, items, close, { width: 320 }) : null, close, { corner: "top_right" });
  }

  openLayer(layer, cx) {
    const known = this.page.rows.find((row) => row.number === layer.number && row.repository === this.detail.repository);
    const { repository, host, project, author, url, updatedAt, baseBranch } = this.detail;
    this.page.select(known ?? { repository, host, project, author, updatedAt, baseBranch, ...layer, url: url.replace(/\d+$/, String(layer.number)), files: null, added: null, removed: null }, cx);
  }

  tabBar(t) {
    const checks = checksSummary(this.detail.checkRuns);
    const { activity } = this;
    return h_flex().w_full().px(16).py(8).gap(10).items_center().border_t_1().border_color(t.borderSoft)
      .child(segmented("pull-tabs", TABS, this.tab, t, (tab, cx) => this.pickTab(tab, cx))).child(div().flex_1())
      .when(this.tab === "summary" && checks !== null, (el) => el.child(h_flex().min_w(0).gap(6).items_center().text_size(TEXT.note).text_color(t.muted).child(markIcon(checks, t)).child(div().min_w(0).truncate().child(checks.label))))
      .when(this.tab === "timeline" && activity !== null, (el) => el
        .child(h_flex().gap(4).items_center().text_size(TEXT.note).text_color(t.muted).child(icon("git-commit-horizontal", 13)).child(String(activity.commits.length)))
        .child(button("timeline-order", this.newestFirst ? "Récentes d'abord" : "Anciennes d'abord", "ghost", t, (cx) => { this.newestFirst = !this.newestFirst; localStorage.setItem("timeline.order", this.newestFirst ? "newest" : "oldest"); cx.notify(); }, { icon: this.newestFirst ? "arrow-down" : "arrow-up", height: 24 })));
  }

  // ── Summary ──

  summary(t) {
    const { detail } = this;
    const section = (id, title, options) => foldingSection(id, title, t, { folded: this.folded, onFlip: this.flip(this.folded), ...options });
    const description = section("description", "Description", { actions: detail.can.edit && this.editor?.name !== "body" ? editButton("body-edit", "Modifier la description", t, (cx) => this.edit("body", detail.body, (body) => ({ body }), cx)) : null });
    const checks = section("checks", "Checks", { extra: detail.checkRuns.length ? String(detail.checkRuns.length) : null });
    const talks = this.activity === null ? null : conversation(this.activity);
    const comments = section("comments", "Conversation", { extra: talks?.length ? String(talks.length) : null });
    const block = ({ head, open }, content) => v_flex().w_full().flex_none().border_t_1().border_color(t.borderSoft).child(head).when(open, (el) => el.child(content().px(16).pb(14)));
    return v_flex().w_full().flex_none()
      .child(this.facts(t))
      .child(block(description, () => div().w_full().child(this.editor?.name === "body" ? this.editor.text.render("body-editor", t) : readable(detail.body) ? foldedText("pull-body", detail.body, t, { open: this.open, onFlip: this.flip(this.open), longest: DESCRIPTION_LINES }) : div().text_size(TEXT.row).text_color(t.muted).child("Aucune description."))))
      .child(div().px(16).pb(12).child(this.talk.reactions("pull-body", null, detail.reactions, t, { host: detail.host, canReact: detail.host === "github" && detail.can.comment })))
      .child(block(checks, () => this.checks(t)))
      .child(block(comments, () => this.comments(t, talks)));
  }

  facts(t) {
    const { detail } = this;
    const reviewers = factLine("users", "Relecteurs", t);
    reviewers.values
      .when(detail.reviewers.length === 0, (el) => el.child(div().h(24).flex().items_center().text_color(t.muted).child("Personne")))
      .children(detail.reviewers.map((reviewer, index) => {
        const mark = REVIEWER_MARKS[reviewer.verdict];
        return h_flex().id(`reviewer-${index}`).h(24).px(6).gap(5).items_center().rounded_full().border_1().border_color(t.border).text_size(TEXT.note).tooltip(`${personName(reviewer)} : ${mark.label}${reviewer.required ? " (relecture obligatoire)" : ""}`)
          .child(avatar(reviewer, t, 15)).child(div().max_w(150).truncate().child(personName(reviewer))).child(markIcon(mark, t, 12));
      }))
      .when(detail.can.requestReviewers, (el) => el.child(this.reviewerMenu.render("reviewer-menu", iconButton("reviewer-add", "plus", "Demander une relecture", t, (cx) => this.reviewerMenu.open(cx), { size: 24, glyph: 13, disabled: this.pending !== null }), t)));
    const labels = factLine("tag", "Étiquettes", t);
    labels.values
      .when(detail.labels.length === 0, (el) => el.child(div().h(24).flex().items_center().text_color(t.muted).child("Aucune")))
      .children(detail.labels.map((label) => labelChip(label, t)))
      .when(detail.can.label, (el) => el.child(this.labelMenu.render("label-menu", iconButton("label-add", "plus", "Changer les étiquettes", t, (cx) => this.labelMenu.open(cx), { size: 24, glyph: 13, disabled: this.pending !== null }), t)));
    return v_flex().w_full().px(16).pt(10).pb(8).gap(4).child(reviewers.line()).child(labels.line())
      .when(detail.blockedBy !== null && ["open", "draft"].includes(detail.state), (el) => el.child(div().pt(6).child(notice("pull-blocked", detail.blockedBy, detail.mergeable === "conflicts" ? "error" : "info", t))));
  }

  checks(t) {
    const { checkRuns } = this.detail;
    if (checkRuns.length === 0) return div().text_size(TEXT.row).text_color(t.muted).child("Aucun check sur ce commit.");
    return v_flex().w_full().gap(2).children(sortedChecks(checkRuns).map((check, index) => this.check(check, index, t)));
  }

  check(check, index, t) {
    const mark = CHECK_MARKS[check.outcome];
    const log = this.logs.get(check.id) ?? null;
    const isFailed = failedChecks([check]).length > 0;
    const lasted = check.startedAt && check.endedAt ? duration(Math.max(0, Date.parse(check.endedAt) - Date.parse(check.startedAt))) : null;
    return v_flex().w_full()
      .child(h_flex().id(`check-${index}`).w_full().min_h(30).px(8).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.row).when(check.hasLog, (el) => el.cursor_pointer().hover((s) => s.bg(t.accent)).tooltip("Lire le journal").on_click((_event, cx) => this.readLog(check, cx)))
        .child(markIcon(mark, t)).child(div().flex_none().max_w(260).truncate().child(check.name))
        .child(div().flex_1().min_w(0).truncate().text_size(TEXT.note).text_color(t.faint).child([check.group, check.description].filter(Boolean).join(" · ") || mark.label))
        .when(check.required, (el) => el.child(badge("Obligatoire", t.muted)))
        .when(lasted !== null, (el) => el.child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(lasted)))
        .when(isFailed, (el) => el.child(button(`check-fix-${index}`, "Corriger", "ghost", t, () => startThread(this.target.project, fixCheckPrompt(this.detail, check, log?.text ?? null)), { icon: "hammer", height: 24, hint: "Ouvrir un thread qui corrige ce check" })))
        .when(check.url !== null, (el) => el.child(iconButton(`check-open-${index}`, "external-link", "Ouvrir sur la forge", t, (cx) => cx.open_url(check.url), { size: 24, glyph: 13 })))
        .when(check.hasLog, (el) => el.child(icon(log ? "chevron-down" : "chevron-right", 12, t.faint))))
      .when(log !== null, (el) => el.child(div().pl(30).pr(4).py(6).child(this.log(log, index, t))));
  }

  log(log, index, t) {
    if (log.state === "reading") return v_flex().gap(8).children([320, 420, 260].map((size) => skeletonLine(size, t, 9)));
    if (log.state === "failed") return notice(`check-log-${index}`, log.message, "warning", t);
    return v_flex().gap(8)
      .when(log.steps.length > 0, (el) => el.child(v_flex().gap(1).children(log.steps.map((step) => h_flex().h(22).gap(7).items_center().text_size(TEXT.note).child(markIcon(CHECK_MARKS[step.outcome], t, 12)).child(div().flex_1().min_w(0).truncate().child(step.name)).when(step.durationMs !== null, (line) => line.child(div().flex_none().text_color(t.faint).child(duration(step.durationMs))))))))
      .child(codeBlock(`check-text-${index}`, log.text, t, { title: log.truncated ? "Fin du journal" : "Journal", tallest: 320 }));
  }

  comments(t, talks) {
    if (this.activityProblem !== null && talks === null) return div().child(notice("activity-problem", this.activityProblem, "warning", t, { action: button("activity-retry", "Réessayer", "outline", t, (cx) => this.read(cx, { refresh: true }), { height: 24 }) }));
    if (talks === null) return v_flex().gap(12).children([360, 280, 420].map((size) => skeletonLine(size, t, 11)));
    if (talks.length === 0) return div().text_size(TEXT.row).text_color(t.muted).child("Personne n'a encore commenté.");
    const hidden = Math.max(0, talks.length - this.conversationsShown);
    return v_flex().w_full().gap(10)
      .when(this.activity.truncated && hidden === 0, (el) => el.child(div().text_size(TEXT.note).text_color(t.muted).child("Les échanges les plus anciens sont sur la forge.")))
      .when(hidden > 0, (el) => el.child(button("comments-older", `Afficher ${Math.min(hidden, CONVERSATIONS_SHOWN)} échanges plus anciens (${hidden} masqués)`, "outline", t, (cx) => { this.conversationsShown += CONVERSATIONS_SHOWN; cx.notify(); })))
      .children(talks.slice(hidden).map((item) => (item.kind === "thread" ? reviewThreadCard(item.thread, t, this.threadHost, { open: this.open, onFlip: this.flip(this.open) }) : this.entry(item.entry, t))));
  }

  /** A comment or a review of the conversation. */
  entry(entry, t) {
    const id = `entry-${entry.id}`;
    const mark = entry.kind === "review" ? VERDICT_MARKS[entry.verdict] : null;
    const body = readable(entry.body ?? "");
    const canFix = body !== "" && entry.author?.id !== this.detail.author?.id && !["approve", "dismissed"].includes(entry.verdict);
    return commentCard(id, { author: entry.author, at: entry.at, url: entry.url, note: mark ? h_flex().flex_none().gap(4).items_center().text_color(t[mark.tone]).child(icon(mark.icon, 12)).child(mark.done) : null }, t, Date.now(), {
      below: [div().w_full().px(12).pb(8).child(this.talk.reactions(entry.id, entry.id, entry.reactions, t, { host: this.detail.host }))],
      right: [...this.talk.editButton(entry, t), ...(canFix ? [button(`${id}-fix`, "Corriger", "ghost", t, () => startThread(this.target.project, fixCommentPrompt(this.detail, entry)), { icon: "hammer", height: 24, hint: "Ouvrir un thread qui traite cette remarque" })] : [])],
      body: body ? this.talk.body(entry, () => foldedText(id, entry.body, t, { open: this.open, onFlip: this.flip(this.open) }), t) : null,
    });
  }

  // ── Timeline ──

  timeline(t) {
    if (this.activity === null) return div().p(16).child(this.comments(t, null));
    const { timeline, threads } = this.activity;
    const byId = new Map(threads.map((thread) => [thread.id, thread]));
    const entries = this.newestFirst ? timeline.toReversed() : timeline;
    const shown = entries.slice(0, this.timelineShown);
    return v_flex().w_full().px(16).pt(14).gap(10)
      .when(entries.length === 0, (el) => el.child(div().text_size(TEXT.row).text_color(t.muted).child("Rien ne s'est encore passé ici.")))
      .children(shown.flatMap((entry) => this.timelineEntry(entry, byId, t)))
      .when(entries.length > shown.length, (el) => el.child(button("timeline-more", `Afficher la suite (${entries.length - shown.length})`, "outline", t, (cx) => { this.timelineShown += TIMELINE_SHOWN; cx.notify(); })));
  }

  timelineEntry(entry, threads, t) {
    if (entry.kind === "comment") return entry.thread ? [] : [this.entry(entry, t)];
    if (entry.kind === "review") {
      return [this.entry(entry, t), ...entry.threads.map((id) => threads.get(id)).filter(Boolean).map((thread) => div().w_full().pl(18).child(reviewThreadCard(thread, t, this.threadHost, { open: this.open, onFlip: this.flip(this.open) })))];
    }
    const isCommit = entry.kind === "commit";
    return [h_flex().id(`event-${entry.id}`).w_full().min_h(24).px(6).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.row).text_color(t.muted)
      .when(isCommit, (el) => el.cursor_pointer().hover((s) => s.bg(t.accent)).tooltip("Voir ce commit").on_click((_event, cx) => { this.tab = "code"; this.code.pick(entry.sha, cx); cx.notify(); }))
      .child(icon(isCommit ? "git-commit-horizontal" : "circle-dot", 13, t.faint))
      .child(div().flex_none().max_w(170).truncate().text_color(t.foreground).child(personName(entry.author)))
      .when(isCommit, (el) => el.child(div().flex_none().font_family(monoFont()).text_size(TEXT.small).child(entry.sha.slice(0, 7))))
      .child(div().flex_1().min_w(0).truncate().child(isCommit ? entry.title : entry.text))
      .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(since(entry.at, Date.now())))];
  }
}

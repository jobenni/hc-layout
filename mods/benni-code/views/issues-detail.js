// One issue beside the list: its state, description, labels, people, linked pull requests and activity.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Scrollbar } from "gpui-base";
import { notify } from "herdr";
import { currentPlace, openThread } from "../client-navigation.js";
import { badge, button, emptyState, iconButton, notice, skeletonLine } from "../ui/controls.js";
import { plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT, TOPBAR_HEIGHT } from "../ui/tokens.js";
import { issueMark, threadsOfIssue } from "./issues-model.js";
import { ConversationComposer } from "./pull-requests-compose.js";
import { STATE_MARKS } from "./pull-requests-model.js";
import { openPullRequest } from "./pull-requests-open.js";
import { CommentActions } from "./pull-requests-reactions.js";
import { DESCRIPTION_LINES, SearchMenu, TextEditor, commentCard, editButton, factLine, foldedText, foldingSection, labelChip, markIcon, personLabel, personName, readable, since, startThread } from "./pull-requests-parts.js";
import { issuePrompt } from "./pull-requests-prompts.js";
import { canOpenSide, openSide } from "./side-open.js";
import { forgeTab } from "./side-tabs-model.js";

const ACTIVITY_SHOWN = 30;

export class IssueDetail {
  constructor(engine, page) {
    this.engine = engine;
    this.page = page;
    this.target = null;
    this.composer = new ConversationComposer({
      canComment: () => this.detail?.can.comment === true, verdicts: () => [], draft: () => null,
      sendComment: (body) => this.write("forge.issue.comment", { body }),
    });
    this.talk = new CommentActions({
      react: (comment, reaction, on) => this.write("forge.issue.react", { comment, reaction, on }),
      edit: (comment, body) => this.write("forge.issue.editComment", { comment, body }),
    });
    this.labelMenu = new SearchMenu({ placeholder: "Chercher une étiquette", asked: (_text, cx) => this.askCandidates("", cx), items: (query) => this.labelItems(query) });
    this.assigneeMenu = new SearchMenu({ placeholder: "Chercher une personne", asked: (text, cx) => this.askCandidates(text, cx), items: (query) => this.assigneeItems(query) });
  }

  show(row, cx) {
    this.target = row === null ? null : { project: row.project, number: row.number };
    this.row = row;
    this.detail = null;
    this.problem = null;
    this.menu = null;
    this.editor = null;
    this.pending = null;
    this.open = new Set();
    this.folded = new Set();
    this.activityShown = ACTIVITY_SHOWN;
    this.candidates = { people: [], labels: [] };
    this.composer.reset();
    this.talk.reset();
    if (row !== null) this.read(cx);
  }

  read(cx, { refresh = false } = {}) {
    const { target } = this;
    if (!target) return;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const detail = await this.engine.rpc("forge.issue", { ...target, refresh });
        if (target !== this.target) return;
        this.detail = detail;
        this.problem = null;
      } catch (error) {
        if (target !== this.target) return;
        this.problem = error.message;
      }
      cx.notify();
    });
  }

  changed(cx) { this.read(cx); }
  refresh(cx) { this.read(cx, { refresh: true }); }

  write(method, params) {
    return this.engine.rpc(method, { ...this.target, ...params });
  }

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

  labelItems(query) {
    const on = new Set(this.detail.labels.map(({ name }) => name));
    return [...new Set([...on, ...this.candidates.labels.map(({ name }) => name)])].filter((name) => name.toLowerCase().includes(query)).slice(0, 60).map((name) => ({
      label: name, icon: "tag", checked: on.has(name),
      run: (cx) => this.act(cx, "labels", "forge.issue.edit", on.has(name) ? { removeLabels: [name] } : { addLabels: [name] }, on.has(name) ? "Étiquette retirée" : "Étiquette ajoutée"),
    }));
  }

  assigneeItems(query) {
    const on = new Set(this.detail.assignees.map(({ id }) => id));
    const people = [...new Map([...this.detail.assignees, ...this.candidates.people].map((person) => [person.id, person])).values()];
    return people.filter((person) => person.kind !== "team" && `${person.name} ${person.login}`.toLowerCase().includes(query)).slice(0, 40).map((person) => ({
      label: personName(person), detail: person.login !== personName(person) ? person.login : null, checked: on.has(person.id),
      run: (cx) => this.act(cx, "assignees", "forge.issue.edit", on.has(person.id) ? { removeAssignees: [person.id] } : { addAssignees: [person.id] }, on.has(person.id) ? "Personne retirée" : "Personne assignée"),
    }));
  }

  editTitle(cx) {
    const field = InputState.new({ value: this.detail.title });
    const finish = (cx, keeps) => {
      if (this.editor?.field !== field) return;
      this.editor = null;
      const title = field.value().trim();
      if (keeps && title && title !== this.detail.title) this.act(cx, "title", "forge.issue.edit", { title }, "Titre modifié");
      cx.notify();
    };
    field.on("submit", (_event, cx) => finish(cx, true));
    this.editor = { name: "title", field, finish };
    cx.timer.after(30, () => field.focus());
    cx.notify();
  }

  editBody(cx) {
    this.editor = { name: "body", text: new TextEditor({ value: this.detail.body, rows: 8, tallest: 24, mayBeEmpty: true, save: (body) => this.write("forge.issue.edit", { body }), close: () => { this.editor = null; } }) };
    cx.timer.after(30, () => this.editor?.text.field.focus());
    cx.notify();
  }

  flip(set) {
    return (id, cx) => { if (!set.delete(id)) set.add(id); cx.notify(); };
  }

  /** The project whose repository holds that pull request: the issue's own when it is one of them. */
  projectOf({ repository }) {
    const projects = this.page.repositories.find((one) => one.repository === repository)?.projects ?? [];
    return projects.includes(this.target.project) ? this.target.project : projects[0] ?? null;
  }

  openLinked(pull, cx) {
    const project = this.projectOf(pull);
    if (project) openPullRequest({ ...pull, project, host: this.detail.host });
    else cx.open_url(pull.url);
  }

  // ── Drawing ──

  render(t, width) {
    if (!this.target) return div();
    const issue = this.detail ?? this.row;
    return v_flex().size_full().relative()
      .child(this.header(issue, t))
      .child(div().flex_1().min_h(0).w_full().relative().child(this.body(t, width)))
      .when(this.detail !== null, (el) => el.child(this.composer.render(t)));
  }

  header(issue, t) {
    const mark = issueMark(issue);
    const now = Date.now();
    const editing = this.editor?.name === "title" ? this.editor : null;
    const title = editing ? h_flex().gap(8).items_center().child(div().flex_1().h(32).px(10).flex().items_center().rounded(RADIUS.lg).border_1().border_color(t.primary).child(div().w_full().child(Input.new(editing.field))))
      .child(button("issue-title-save", "Enregistrer", "primary", t, (cx) => editing.finish(cx, true))).child(button("issue-title-cancel", "Annuler", "ghost", t, (cx) => editing.finish(cx, false)))
      : h_flex().gap(6).items_start().child(div().flex_1().min_w(0).whitespace_normal().text_size(17).line_height("24px").font_semibold().child(issue.title))
        .when(this.detail?.can.edit === true, (el) => el.child(editButton("issue-title-edit", "Modifier le titre", t, (cx) => this.editTitle(cx))));
    return v_flex().w_full().flex_none().border_b_1().border_color(t.border)
      .child(h_flex().h(TOPBAR_HEIGHT).w_full().pl(16).pr(10).gap(6).items_center()
        .child(h_flex().flex_1().min_w(0).gap(6).items_center().text_size(TEXT.note)
          .child(div().min_w(0).truncate().text_color(t.muted).font_medium().child(issue.repository))
          .child(h_flex().id("issue-number").flex_none().gap(3).items_center().font_medium().text_color(t[mark.tone]).cursor_pointer().hover((s) => s.opacity(0.75)).tooltip("Ouvrir sur la forge").on_click((_event, cx) => cx.open_url(issue.url)).child(`#${issue.number}`).child(icon("external-link", 11))))
        .when(this.detail !== null, (el) => el.children(this.actions(t, mark)))
        .when(Boolean(this.page.openInPage), (el) => el.child(iconButton("issue-in-page", "maximize-2", "Ouvrir dans la page des issues", t, (cx) => this.page.openInPage(cx), { glyph: 14 })))
        .child(iconButton("issue-close", "x", "Fermer ce volet", t, (cx) => this.page.select(null, cx))))
      .child(v_flex().px(16).pb(12).gap(10).child(title)
        .child(h_flex().gap(8).items_center().text_size(TEXT.note).text_color(t.muted)
          .when(issue.type !== null, (el) => el.child(badge(issue.type, t.info)))
          .child(div().min_w(0).child(personLabel(issue.author, t))).child(div().flex_none().child(`ouverte ${since(issue.createdAt, now)}`))
          .when(issue.closedAt !== null, (el) => el.child(div().flex_none().child(`fermée ${since(issue.closedAt, now)}`)))))
      .when(this.problem !== null && this.detail !== null, (el) => el.child(div().px(16).pb(10).child(notice("issue-stale", this.problem, "warning", t))));
  }

  /** Its state, the thread to start from it, and the rest in a menu. */
  actions(t, mark) {
    const { detail } = this;
    const close = (cx) => { this.menu = null; cx.notify(); };
    const open = (menu) => (cx) => { this.menu = this.menu === menu ? null : menu; cx.notify(); };
    const linked = threadsOfIssue(detail, this.engine.shell?.threads ?? []);
    const start = (cx) => { this.menu = null; startThread(this.target.project, issuePrompt(detail)); cx.notify(); };
    const states = detail.states.map((state) => ({ label: state.name, icon: state.closes ? "circle-check" : "circle-dot", checked: state.name === detail.stateName, disabled: state.name === detail.stateName,
      run: (cx) => this.act(cx, "state", "forge.issue.setState", { state: state.id }, `État : ${state.name}`) }));
    return [
      detail.can.setState && states.length > 0
        ? popover("issue-state-menu", button("issue-state", mark.label, "outline", t, open("state"), { icon: mark.icon, trailing: "chevron-down", disabled: this.pending !== null }), this.menu === "state" ? menuSurface("issue-state-list", t, states, close, { width: 220 }) : null, close, { corner: "top_right" })
        : badge(mark.label, t[mark.tone], { icon: mark.icon }),
      button("issue-start", "Démarrer un thread", "primary", t, start, { icon: "square-pen", hint: "Ouvrir un nouveau thread avec cette issue" }),
      popover("issue-menu", iconButton("issue-more", "ellipsis", "Autres actions", t, open("more"), { on: this.menu === "more" }), this.menu === "more" ? menuSurface("issue-menu-list", t, [
        ...(linked.length ? [{ title: "Threads qui la nomment" }, ...linked.slice(0, 6).map((thread) => ({ label: thread.title, icon: "message-square", run: () => openThread(thread.id) })), "separator"] : []),
        { label: "Ouvrir sur la forge", icon: "external-link", run: (cx) => cx.open_url(detail.url) },
        canOpenSide() && !this.page.openInPage && currentPlace().kind === "thread" ? { label: "Garder à côté du fil", icon: "panel-right", run: () => openSide(forgeTab("issue", detail)) } : null,
        { label: "Copier le lien", icon: "link", run: (cx) => cx.write_to_clipboard(detail.url) },
        { label: "Actualiser", icon: "refresh-cw", run: (cx) => this.refresh(cx) },
      ], close, { width: 270 }) : null, close, { corner: "top_right" }),
    ];
  }

  body(t, width) {
    if (this.detail === null) {
      return this.problem !== null ? emptyState("issue-problem", "circle-alert", "Cette issue ne se lit pas", this.problem, t, { action: button("issue-retry", "Réessayer", "outline", t, (cx) => { this.problem = null; this.read(cx, { refresh: true }); }) })
        : v_flex().size_full().p(16).gap(16).children([220, 380, 440, 300, 420].map((size) => skeletonLine(Math.min(size, width - 40), t, 12)));
    }
    return div().size_full().relative()
      .child(this.content(t).id("issue-body").absolute().inset_0().overflow_y_scroll())
      .child(Scrollbar.vertical("issue-body").absolute().inset_0());
  }

  content(t) {
    const { detail } = this;
    const { can } = detail;
    const section = (id, title, options) => foldingSection(id, title, t, { folded: this.folded, onFlip: this.flip(this.folded), ...options });
    const block = ({ head, open }, content) => v_flex().w_full().flex_none().border_b_1().border_color(t.borderSoft).child(head).when(open, (el) => el.child(div().w_full().px(16).pb(14).child(content())));
    const description = section("description", "Description", { extra: can.edit && !can.editBody ? "se modifie sur la forge" : null, actions: can.editBody && this.editor?.name !== "body" ? editButton("issue-body-edit", "Modifier la description", t, (cx) => this.editBody(cx)) : null });
    const linked = section("linked", "Pull requests liées", { extra: String(detail.pullRequests.length) });
    const activity = section("activity", "Activité", { extra: detail.comments ? plural(detail.comments, "commentaire") : null });
    return v_flex().w_full()
      .child(block(description, () => (this.editor?.name === "body" ? this.editor.text.render("issue-body-editor", t)
        : readable(detail.body) ? foldedText("issue-text", detail.body, t, { open: this.open, onFlip: this.flip(this.open), longest: DESCRIPTION_LINES }) : div().text_size(TEXT.row).text_color(t.muted).child("Aucune description."))))
      .when(detail.host === "github", (el) => el.child(div().px(16).pt(10).child(this.talk.reactions("issue-body", null, detail.reactions, t, { canReact: can.comment }))))
      .child(this.facts(t))
      .when(detail.pullRequests.length > 0, (el) => el.child(block(linked, () => v_flex().w_full().gap(2).children(detail.pullRequests.map((pull, index) => h_flex().id(`linked-${index}`).w_full().h(30).px(8).gap(8).items_center().rounded(RADIUS.md).text_size(TEXT.row).cursor_pointer().hover((s) => s.bg(t.accent)).on_click((_event, cx) => this.openLinked(pull, cx))
        .child(markIcon(STATE_MARKS[pull.state], t)).child(div().flex_none().text_color(t.faint).child(`#${pull.number}`)).child(div().flex_1().min_w(0).truncate().child(pull.title)).child(icon(this.projectOf(pull) ? "arrow-right" : "external-link", 12, t.faint)))))))
      .child(block(activity, () => this.activity(t)))
      .child(div().h(80).w_full().flex_none());
  }

  facts(t) {
    const { detail } = this;
    const nobody = (text) => div().h(24).flex().items_center().text_color(t.muted).child(text);
    const labels = factLine("tag", "Étiquettes", t);
    labels.values.when(detail.labels.length === 0, (el) => el.child(nobody("Aucune"))).children(detail.labels.map((label) => labelChip(label, t)))
      .when(detail.can.label, (el) => el.child(this.labelMenu.render("issue-labels", iconButton("issue-label-add", "plus", "Changer les étiquettes", t, (cx) => this.labelMenu.open(cx), { size: 24, glyph: 13, disabled: this.pending !== null }), t)));
    const people = factLine("users", "Assignée à", t);
    people.values.when(detail.assignees.length === 0, (el) => el.child(nobody("Personne")))
      .children(detail.assignees.map((person) => h_flex().h(24).max_w(200).px(6).items_center().rounded_full().border_1().border_color(t.border).text_size(TEXT.note).child(personLabel(person, t, 15))))
      .when(detail.can.assign, (el) => el.child(this.assigneeMenu.render("issue-assignees", iconButton("issue-assignee-add", "plus", "Changer les personnes", t, (cx) => this.assigneeMenu.open(cx), { size: 24, glyph: 13, disabled: this.pending !== null }), t)));
    return v_flex().w_full().flex_none().px(16).pt(10).pb(8).gap(4).child(labels.line()).child(people.line());
  }

  activity(t) {
    const { timeline, truncated } = this.detail;
    const hidden = Math.max(0, timeline.length - this.activityShown);
    if (timeline.length === 0) return div().text_size(TEXT.row).text_color(t.muted).child("Rien ne s'est encore passé ici.");
    return v_flex().w_full().gap(10)
      .when(truncated && hidden === 0, (el) => el.child(div().text_size(TEXT.note).text_color(t.muted).child("Les échanges les plus anciens sont sur la forge.")))
      .when(hidden > 0, (el) => el.child(button("issue-older", `Afficher la suite (${hidden} plus anciens)`, "outline", t, (cx) => { this.activityShown += ACTIVITY_SHOWN; cx.notify(); })))
      .children(timeline.slice(hidden).map((entry) => this.entry(entry, t)));
  }

  entry(entry, t) {
    const now = Date.now();
    if (entry.kind === "comment") {
      return commentCard(`issue-entry-${entry.id}`, { author: entry.author, at: entry.at, url: entry.url, note: entry.editedAt ? div().flex_none().child("modifié") : null }, t, now,
        {
          right: this.talk.editButton(entry, t),
          body: v_flex().w_full().gap(8).child(this.talk.body(entry, () => foldedText(`issue-comment-${entry.id}`, entry.body, t, { open: this.open, onFlip: this.flip(this.open) }), t))
            .when(this.detail.host === "github", (el) => el.child(this.talk.reactions(entry.id, entry.id, entry.reactions, t))),
        });
    }
    return h_flex().w_full().min_h(22).px(4).gap(7).items_center().text_size(TEXT.note).text_color(t.muted)
      .child(div().flex_none().max_w(180).text_color(t.foreground).child(personLabel(entry.author, t, 15)))
      .child(div().flex_1().min_w(0).truncate().child(entry.text ?? entry.title ?? "")).child(div().flex_none().text_color(t.faint).child(since(entry.at, now)));
  }
}

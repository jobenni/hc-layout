// The « new issue » dialog: a project, a title, a description, and a kind, labels and people when the forge has them.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, TextareaState } from "gpui-base";
import { notify } from "herdr";
import { button, notice } from "../ui/controls.js";
import { menuSurface, popover } from "../ui/menu.js";
import { TEXT } from "../ui/tokens.js";
import { bindDialogKeys, dialogLayer, field } from "./git-dialogs-parts.js";
import { repositoryName } from "./pull-requests-model.js";
import { SearchMenu, personName } from "./pull-requests-parts.js";

const LAST_PROJECT_KEY = "issues.lastProject";

class IssueDialog {
  /** `projects`: [{ id, name, repository }]; `onDone(created, cx)` with { project, number, url }. */
  constructor(engine, { projects, project, onDone, onClose }) {
    Object.assign(this, { engine, projects, onDone, onClose });
    this.busy = false;
    this.problem = null;
    this.menu = null;
    this.labels = [];
    this.people = [];
    this.type = null;
    this.candidates = { people: [], labels: [], issueTypes: [] };
    this.project = [project, localStorage.getItem(LAST_PROJECT_KEY)].map((id) => projects.find((one) => one.id === id)).find(Boolean) ?? projects[0] ?? null;
    this.title = InputState.new({ placeholder: "Titre" });
    this.title.on("change", (_event, cx) => cx.notify());
    this.title.on("submit", (_event, cx) => this.create(cx));
    this.body = TextareaState.new({ placeholder: "Description, en Markdown", rows: 6 });
    this.body.set_auto_grow(6, 14);
    this.projectMenu = new SearchMenu({ placeholder: "Chercher un projet", items: (query) => this.projects.filter(({ name, repository }) => `${name} ${repository}`.toLowerCase().includes(query)).map((one) => ({ label: one.name, detail: one.repository, icon: "folder-git-2", checked: one.id === this.project?.id, run: (cx) => this.pick(one, cx) })) });
    this.labelMenu = this.listMenu("Chercher une étiquette", "labels", () => this.candidates.labels.map(({ name }) => ({ id: name, name })));
    this.peopleMenu = this.listMenu("Chercher une personne", "people", () => this.candidates.people.filter(({ kind }) => kind !== "team").map((person) => ({ id: person.id, name: personName(person) })), (text, cx) => this.readCandidates(cx, text));
  }

  listMenu(placeholder, list, choices, asked = () => {}) {
    return new SearchMenu({ placeholder, asked, items: (query) => [...new Map([...this[list], ...choices()].map((one) => [one.id, one])).values()].filter(({ name }) => name.toLowerCase().includes(query)).slice(0, 50).map((one) => {
      const on = this[list].some(({ id }) => id === one.id);
      return { label: one.name, checked: on, staysOpen: true, run: (cx) => { this[list] = on ? this[list].filter(({ id }) => id !== one.id) : [...this[list], one]; cx.notify(); } };
    }) });
  }

  pick(project, cx) {
    this.project = project;
    this.labels = [];
    this.people = [];
    this.type = null;
    this.candidates = { people: [], labels: [], issueTypes: [] };
    this.readCandidates(cx);
  }

  readCandidates(cx, text = "") {
    const { project } = this;
    if (!project) return;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const candidates = await this.engine.rpc("forge.candidates", { project: project.id, ...(text ? { text } : {}) });
        if (project !== this.project) return;
        this.candidates = candidates;
        this.type ??= candidates.issueTypes[0] ?? null;
      } catch (error) {
        if (project === this.project) this.problem = error.message;
      }
      cx.notify();
    });
  }

  close(cx) {
    if (this.busy) return;
    this.onClose(cx);
    cx.notify();
  }

  create(cx) {
    const title = this.title.value().trim();
    if (this.busy || !title || !this.project) return;
    this.busy = true;
    this.problem = null;
    cx.notify();
    const { project } = this;
    cx.spawn(async (cx) => {
      try {
        const created = await this.engine.rpc("forge.issue.create", {
          project: project.id, title, body: this.body.value(), ...(this.labels.length ? { labels: this.labels.map(({ id }) => id) } : {}),
          ...(this.people.length ? { assignees: this.people.map(({ id }) => id) } : {}), ...(this.type ? { type: this.type } : {}),
        });
        localStorage.setItem(LAST_PROJECT_KEY, project.id);
        notify({ title: `Issue #${created.number} créée`, body: title, level: "success", timeout: 3000 });
        this.onClose(cx);
        this.onDone({ project: project.id, ...created }, cx);
      } catch (error) {
        this.problem = error.message;
      }
      this.busy = false;
      cx.notify();
    });
  }

  render(t) {
    const names = (list, none) => (list.length ? list.map(({ name }) => name).join(", ") : none);
    const close = (cx) => { this.menu = null; cx.notify(); };
    const { issueTypes } = this.candidates;
    const choice = (id, text, glyph, menu) => menu.render(`${id}-menu`, button(id, text.length > 34 ? `${text.slice(0, 33)}…` : text, "outline", t, (cx) => menu.open(cx), { icon: glyph, trailing: "chevron-down" }), t);
    const content = v_flex().gap(14)
      .child(h_flex().gap(8).items_center().flex_wrap().text_size(TEXT.row)
        .child(choice("issue-new-project", this.project ? [...new Set([this.project.name, repositoryName(this.project.repository)])].join(" · ") : "Choisir un projet", "folder-git-2", this.projectMenu))
        .when(issueTypes.length > 0, (el) => el.child(popover("issue-new-type-menu", button("issue-new-type", this.type ?? issueTypes[0], "outline", t, (cx) => { this.menu = "type"; cx.notify(); }, { icon: "circle-dot", trailing: "chevron-down" }),
          this.menu === "type" ? menuSurface("issue-new-types", t, issueTypes.map((type) => ({ label: type, checked: type === this.type, run: (cx) => { this.type = type; cx.notify(); } })), close, { width: 220 }) : null, close))))
      .child(field("issue-new-title", "Titre", this.title, t))
      .child(field("issue-new-body", "Description", this.body, t, { area: true }))
      .child(h_flex().gap(8).items_center().flex_wrap().child(choice("issue-new-labels", names(this.labels, "Étiquettes"), "tag", this.labelMenu)).child(choice("issue-new-people", names(this.people, "Assigner"), "users", this.peopleMenu)))
      .when(this.problem !== null, (el) => el.child(notice("issue-new-problem", this.problem, "error", t)));
    const footer = h_flex().gap(8)
      .child(button("issue-new-cancel", "Annuler", "ghost", t, (cx) => this.close(cx), { disabled: this.busy }))
      .child(button("issue-new-create", this.busy ? "Création…" : "Créer l'issue", "primary", t, (cx) => this.create(cx), { disabled: this.busy || !this.project || !this.title.value().trim() }));
    return dialogLayer("issue-dialog", { title: "Nouvelle issue", width: 580, content: div().child(content), footer, onClose: (cx) => this.close(cx), onConfirm: (cx) => this.create(cx) }, t);
  }
}

export function openIssueDialog(cx, engine, options) {
  bindDialogKeys(cx);
  const dialog = new IssueDialog(engine, options);
  dialog.readCandidates(cx);
  cx.timer.after(30, () => dialog.title.focus());
  return dialog;
}

// The issues of every project (work items on Azure DevOps): what sets this page apart from the pull requests' one.

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { button } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { openIssueDialog } from "./issues-create.js";
import { IssueDetail } from "./issues-detail.js";
import { issueRowOf, takeAskedIssue } from "./issues-open.js";
import { ISSUES_VIEW, ISSUE_INVOLVEMENTS, ISSUE_SORTS, ISSUE_STATES, issueGroups, issueMark, issuesRequest } from "./issues-model.js";
import { ForgePage } from "./pull-requests-pages.js";
import { avatar, markIcon, markWord } from "./pull-requests-parts.js";

const ASSIGNEES_SHOWN = 3;

const ISSUES_KIND = {
  id: "issues",
  title: "Issues",
  icon: "circle-dot",
  defaults: ISSUES_VIEW,
  searchHint: "Rechercher une issue",
  none: "Aucune issue",
  sorts: ISSUE_SORTS,
  sortsOnHost: true,
  filterMenus: (page) => [
    page.choiceMenu("state", "État", "circle-dot", ISSUE_STATES),
    page.choiceMenu("involvement", "Me concernant", "users", ISSUE_INVOLVEMENTS),
    page.personMenu("assignee", "Assignée à", (row) => row.assignees),
    page.labelMenu(),
    page.projectMenu(),
  ],
  async read(engine, view, { limit, refresh }) {
    const { issues, ...answer } = await engine.rpc("forge.issues", { ...issuesRequest(view, limit), refresh });
    return { ...answer, rows: issues };
  },
  groups: issueGroups,
  matches: (row, words) => { const target = `#${row.number} ${row.title} ${row.repository} ${row.type ?? ""} ${row.author?.name ?? ""} ${row.assignees.map(({ name }) => name).join(" ")}`.toLowerCase(); return words.every((word) => target.includes(word)); },
  row(row, t) {
    const mark = issueMark(row);
    return {
      mark: markIcon(mark, t, 15),
      number: `#${row.number}`,
      status: row.assignees.slice(0, ASSIGNEES_SHOWN).map((person) => avatar(person, t, 17)),
      meta: [
        ...(row.type ? [div().flex_none().max_w(150).truncate().child(row.type)] : []),
        div().flex_none().max_w(150).child(markWord(mark, t)),
        ...(row.comments > 0 ? [h_flex().flex_none().gap(3).items_center().child(icon("message-square", 12)).child(String(row.comments))] : []),
      ],
    };
  },
  detail: (engine, page) => new IssueDetail(engine, page),
  asked: takeAskedIssue,
  headerActions: (page, t) => button("issue-new", "Nouvelle issue", "primary", t, (cx) => page.create(cx), { icon: "plus", disabled: page.repositories.length === 0 }),
};

export class IssuesScreen extends ForgePage {
  constructor(engine) {
    super(engine, ISSUES_KIND);
  }

  create(cx) {
    const names = new Map((this.engine.shell?.projects ?? []).map((project) => [project.id, project.name]));
    const projects = this.repositories.flatMap(({ projects, repository }) => projects.map((id) => ({ id, name: names.get(id) ?? repository.split("/").at(-1), repository }))).sort((one, other) => one.name.localeCompare(other.name));
    this.dialog = openIssueDialog(cx, this.engine, { projects, project: this.view.project, onClose: () => { this.dialog = null; }, onDone: (created, cx) => this.openCreated(created, projects, cx) });
    cx.notify();
  }

  /** Shown at once, before any list has it. */
  openCreated({ project, number, url }, projects, cx) {
    const { repository } = projects.find((one) => one.id === project);
    const { host } = this.repositories.find((one) => one.projects.includes(project));
    this.select(issueRowOf({ project, number, url, repository, host }), cx);
  }
}

// Issues on GitHub.

import { ACTOR, REACTIONS, editComment, labelOf, personOf, quoted, react, reactionsOf, searchEach, searchWords } from "./github.js";
import { ISSUE_TIMELINE, timelineEntry } from "./github-events.js";
import { changeLabels } from "./github-pulls.js";

const ROW = "number title url state stateReason createdAt updatedAt closedAt author { ...Actor } assignees(first: 20) { nodes { ...Actor } } labels(first: 20) { nodes { name color description } } comments { totalCount }";
const STATES = [
  { id: "open", name: "Ouverte", closes: false }, { id: "completed", name: "Terminée", closes: true },
  { id: "not_planned", name: "Non prévue", closes: true }, { id: "duplicate", name: "Doublon", closes: true },
];

const stateIdOf = ({ state, stateReason }) => (state === "OPEN" ? "open" : { NOT_PLANNED: "not_planned", DUPLICATE: "duplicate" }[stateReason] ?? "completed");

const rowOf = (node, repository) => ({
  project: repository.projects[0], host: "github", repository: repository.repository, number: node.number, title: node.title, url: node.url,
  state: node.state === "OPEN" ? "open" : "closed", stateName: STATES.find(({ id }) => id === stateIdOf(node)).name, type: null, author: personOf(node.author),
  assignees: node.assignees.nodes.map(personOf), labels: node.labels.nodes.map(labelOf), comments: node.comments.totalCount, createdAt: node.createdAt, updatedAt: node.updatedAt, closedAt: node.closedAt,
});

const STATE_WORDS = { open: "is:open", closed: "is:closed", all: "" };
const INVOLVEMENT_WORDS = { all: "", assigned: "assignee:@me", authored: "author:@me", mentioned: "mentions:@me" };

export function issueQualifiers({ state = "open", involvement = "all", text, labels = [], assignee, sort = "updated" }) {
  return ["is:issue", STATE_WORDS[state], INVOLVEMENT_WORDS[involvement], ...labels.map((label) => `label:${quoted(label)}`), assignee && `assignee:${quoted(assignee)}`, searchWords(text), `sort:${sort}-desc`].filter(Boolean).join(" ");
}

const DETAIL = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { viewerPermission issue(number: $number) { ${ROW} id body locked ${REACTIONS} viewerCanUpdate viewerCanClose viewerCanReopen viewerCanLabel
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number title url state isDraft repository { nameWithOwner } } } ${ISSUE_TIMELINE} } } } ${ACTOR}`;

const CANDIDATES = `query($owner: String!, $name: String!, $text: String!) { repository(owner: $owner, name: $name) {
  labels(first: 100, orderBy: { field: NAME, direction: ASC }) { nodes { name color description } } assignableUsers(first: 50, query: $text) { nodes { ...Actor } } } } ${ACTOR}`;

export class GitHubIssues {
  constructor(github) { this.github = github; }

  list(repositories, filters) {
    return searchEach(this.github, repositories, { qualifiers: issueQualifiers(filters), limit: filters.limit, fields: `... on Issue { ${ROW} }`, fragments: ACTOR, toRow: rowOf });
  }

  async detail({ folder, owner, name, ...repository }, number) {
    const { repository: { issue, viewerPermission } } = await this.github.graphql(folder, DETAIL, { owner, name, number });
    const canWrite = ["ADMIN", "MAINTAIN", "WRITE", "TRIAGE"].includes(viewerPermission);
    const { nodes, pageInfo } = issue.timelineItems;
    return {
      ...rowOf(issue, repository), body: issue.body, reactions: reactionsOf(issue), timeline: nodes.map((node) => timelineEntry(node)).filter(Boolean),
      pullRequests: issue.closedByPullRequestsReferences.nodes.map(({ number: pull, title, url, state, isDraft, repository: { nameWithOwner } }) => ({ number: pull, title, url, state: state === "OPEN" ? (isDraft ? "draft" : "open") : state.toLowerCase(), repository: nameWithOwner })),
      states: STATES.map((state) => ({ ...state })), truncated: pageInfo.hasPreviousPage,
      can: { comment: !issue.locked || canWrite, edit: issue.viewerCanUpdate, editBody: issue.viewerCanUpdate, setState: issue.viewerCanClose || issue.viewerCanReopen, label: issue.viewerCanLabel, assign: canWrite },
    };
  }

  async candidates({ folder, owner, name }, text) {
    const { repository: { labels, assignableUsers } } = await this.github.graphql(folder, CANDIDATES, { owner, name, text });
    return { people: assignableUsers.nodes.map(personOf), labels: labels.nodes.map(labelOf), issueTypes: [] };
  }

  async create({ folder, owner, name }, { title, body = "", labels = [], assignees = [] }) {
    const { number, html_url: url } = await this.github.rest(folder, "POST", `repos/${owner}/${name}/issues`, { title, body, labels, assignees });
    return { number, url };
  }

  async comment({ folder, owner, name }, number, { body }) {
    await this.github.rest(folder, "POST", `repos/${owner}/${name}/issues/${number}/comments`, { body });
  }

  async react({ folder, owner, name }, number, { comment = null, ...reaction }) {
    const subject = comment ?? (await this.github.graphql(folder, "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { issue(number: $number) { id } } }", { owner, name, number })).repository.issue.id;
    await react(this.github, folder, subject, reaction);
  }

  async editComment({ folder }, _number, { comment, body }) {
    await editComment(this.github, folder, comment, body);
  }

  async edit({ folder, owner, name }, number, { title, body, addLabels = [], removeLabels = [], addAssignees = [], removeAssignees = [] }) {
    const path = `repos/${owner}/${name}/issues/${number}`;
    if (title !== undefined || body !== undefined) await this.github.rest(folder, "PATCH", path, { title, body });
    await changeLabels(this.github, folder, `${path}/labels`, { add: addLabels, remove: removeLabels });
    if (addAssignees.length > 0) await this.github.rest(folder, "POST", `${path}/assignees`, { assignees: addAssignees });
    if (removeAssignees.length > 0) await this.github.rest(folder, "DELETE", `${path}/assignees`, { assignees: removeAssignees });
  }

  async setState({ folder, owner, name }, number, { state }) {
    const known = STATES.find(({ id }) => id === state);
    if (!known) throw new Error("État d'issue inconnu");
    await this.github.rest(folder, "PATCH", `repos/${owner}/${name}/issues/${number}`, known.closes ? { state: "closed", state_reason: state } : { state: "open" });
  }
}

// Work items of an Azure DevOps project, shown as issues.

import { iso, organizationUrl, personOf, projectUrl } from "./azure.js";
import { htmlToMarkdown } from "./html-markdown.js";
import { ForgeProblem, unsupported } from "./problem.js";

const FIELDS = ["System.Title", "System.State", "System.WorkItemType", "System.AssignedTo", "System.CreatedBy", "System.CreatedDate", "System.ChangedDate", "System.Tags", "System.CommentCount", "Microsoft.VSTS.Common.ClosedDate"];
const LISTED_CATEGORIES = ["Epic", "Feature", "Requirement", "Bug", "Task"];
const CLOSED_CATEGORIES = new Set(["Completed", "Removed"]);
const USUAL_TYPES = ["Issue", "Product Backlog Item", "User Story", "Requirement", "Bug", "Task"];
const BODY_FIELDS = ["Microsoft.VSTS.TCM.ReproSteps", "System.Description"];
const TYPES_MS = 60 * 60 * 1000;
const COMMENTS = "api-version=7.1-preview.4";
const PULL_REQUEST_LINK = /^vstfs:\/\/\/Git\/PullRequestId\/[^/%]+(?:%2F|\/)([^/%]+)(?:%2F|\/)(\d+)$/i;
const LINKED_MAX = 20;
const PULL_REQUEST_STATE = { completed: "merged", abandoned: "closed" };

const quoted = (text) => `'${text.replaceAll("'", "''")}'`;
const tagsOf = (tags = "") => tags.split(";").map((tag) => tag.trim()).filter(Boolean);
const workItemUrl = (repository, number) => `${projectUrl(repository)}/_workitems/edit/${number}`;
const workItemApi = (repository, path) => `${projectUrl(repository)}/_apis/wit/${path}`;

export function workItemQuery({ state = "open", involvement = "all", text = "", labels = [], assignee, sort = "updated" }, types) {
  const closed = [...new Set(types.flatMap(({ states }) => states.filter(({ closes }) => closes).map(({ name }) => name)))].map(quoted).join(", ");
  const words = text.trim();
  return ["SELECT [System.Id] FROM workitems WHERE [System.TeamProject] = @project",
    `AND (${LISTED_CATEGORIES.map((category) => `[System.WorkItemType] IN GROUP 'Microsoft.${category}Category'`).join(" OR ")})`,
    state !== "all" && closed && `AND [System.State] ${state === "open" ? "NOT IN" : "IN"} (${closed})`,
    { all: "", assigned: "AND [System.AssignedTo] = @me", authored: "AND [System.CreatedBy] = @me", mentioned: "AND [System.Id] IN (@RecentMentions)" }[involvement],
    words && (/^#?\d+$/.test(words) ? `AND [System.Id] = ${words.replace("#", "")}` : `AND [System.Title] CONTAINS ${quoted(words)}`),
    ...labels.map((label) => `AND [System.Tags] CONTAINS ${quoted(label)}`), assignee && `AND [System.AssignedTo] = ${quoted(assignee)}`,
    `ORDER BY [System.${sort === "created" ? "CreatedDate" : "ChangedDate"}] DESC`].filter(Boolean).join(" ");
}

function eventsOf(updates) {
  const texts = {
    "System.State": ({ oldValue, newValue }) => oldValue && `a changé l'état de « ${oldValue} » à « ${newValue} »`,
    "System.AssignedTo": ({ oldValue, newValue }) => (newValue ? `a assigné ${newValue.displayName}` : oldValue && `a retiré l'assignation de ${oldValue.displayName}`),
    "System.Title": ({ oldValue, newValue }) => oldValue && `a renommé « ${oldValue} » en « ${newValue} »`,
    "System.Tags": ({ oldValue, newValue }) => {
      const [before, after] = [tagsOf(oldValue), tagsOf(newValue)];
      const [added, removed] = [after.filter((tag) => !before.includes(tag)), before.filter((tag) => !after.includes(tag))];
      return [added.length > 0 && `a ajouté ${added.join(", ")}`, removed.length > 0 && `a retiré ${removed.join(", ")}`].filter(Boolean).join(" et ");
    },
  };
  return updates.flatMap(({ id, revisedBy, fields = {} }) => Object.entries(texts).flatMap(([field, textOf]) => {
    const text = id > 1 && fields[field] ? textOf(fields[field]) : null;
    // The last revision's own date is a placeholder in year 9999; the change date is the real one.
    return text ? [{ id: `update:${id}:${field}`, at: iso(fields["System.ChangedDate"]?.newValue), author: personOf(revisedBy), kind: "event", event: field.replace("System.", "").toLowerCase(), text }] : [];
  })).filter(({ at }) => at);
}

export class AzureIssues {
  constructor(azure) {
    this.azure = azure;
    this.typesByProject = new Map();
  }

  /** Several repositories of one project share its work items: they are asked once. */
  list(repositories, filters) {
    const byProject = new Map();
    for (const repository of repositories) {
      const known = byProject.get(projectUrl(repository));
      if (known) known.projects.push(...repository.projects);
      else byProject.set(projectUrl(repository), { ...repository, projects: [...repository.projects], repository: `${repository.organization}/${repository.project}` });
    }
    return [...byProject.values()].map((repository) => ({ repositories: [repository], load: () => this.listOne(repository, filters) }));
  }

  types(repository) {
    const key = projectUrl(repository);
    const known = this.typesByProject.get(key);
    if (known && known.expiresAt > Date.now()) return known.types;
    const types = this.azure.request(workItemApi(repository, "workitemtypes")).then(({ value }) => value.filter(({ isDisabled }) => !isDisabled).map(({ name, states }) => ({ name, states: states.map((state) => ({ id: state.name, name: state.name, closes: CLOSED_CATEGORIES.has(state.category) })) })));
    this.typesByProject.set(key, { types, expiresAt: Date.now() + TYPES_MS });
    types.catch(() => this.typesByProject.delete(key));
    return types;
  }

  rowOf({ id, fields }, repository, types) {
    const type = types.find(({ name }) => name === fields["System.WorkItemType"]);
    const isClosed = type?.states.find(({ name }) => name === fields["System.State"])?.closes ?? false;
    return {
      project: repository.projects[0], host: "azure", repository: `${repository.organization}/${repository.project}`, number: id, title: fields["System.Title"], url: workItemUrl(repository, id),
      state: isClosed ? "closed" : "open", stateName: fields["System.State"], type: fields["System.WorkItemType"], author: personOf(fields["System.CreatedBy"]),
      assignees: fields["System.AssignedTo"] ? [personOf(fields["System.AssignedTo"])] : [], labels: tagsOf(fields["System.Tags"]).map((name) => ({ name, color: null, description: null })),
      comments: fields["System.CommentCount"] ?? 0, createdAt: iso(fields["System.CreatedDate"]), updatedAt: iso(fields["System.ChangedDate"]), closedAt: isClosed ? iso(fields["Microsoft.VSTS.Common.ClosedDate"]) : null,
    };
  }

  async listOne(repository, filters) {
    const types = await this.types(repository);
    const { workItems } = await this.azure.request(workItemApi(repository, `wiql?$top=${filters.limit + 1}`), { method: "POST", body: { query: workItemQuery(filters, types) } });
    if (workItems.length === 0) return { rows: [], problems: [], hasMore: false };
    const ids = workItems.slice(0, filters.limit).map(({ id }) => id);
    const { value } = await this.azure.request(workItemApi(repository, "workitemsbatch"), { method: "POST", body: { ids, fields: FIELDS, errorPolicy: "omit" } });
    const rows = value.filter(Boolean).map((item) => this.rowOf(item, repository, types));
    // A state name may close one type and not another: the query cannot tell, the type can.
    return { rows: rows.filter(({ state }) => !filters.state || filters.state === "all" || state === filters.state), problems: [], hasMore: workItems.length > filters.limit };
  }

  async read(repository, number) {
    const item = await this.azure.request(workItemApi(repository, `workitems/${number}?$expand=all`));
    const field = BODY_FIELDS.find((name) => item.fields[name]) ?? (item.fields["System.WorkItemType"] === "Bug" ? BODY_FIELDS[0] : BODY_FIELDS[1]);
    const text = item.fields[field] ?? "";
    return { item, field, text, isMarkdown: !text || item.multilineFieldsFormat?.[field]?.toLowerCase() === "markdown" };
  }

  async detail(repository, number) {
    const [viewer, types, { item, text, isMarkdown }, { comments, totalCount }, { value: updates }] = await Promise.all([
      this.azure.viewer(repository.organization), this.types(repository), this.read(repository, number), this.azure.request(workItemApi(repository, `workItems/${number}/comments?$top=100&order=desc`), { version: COMMENTS }), this.azure.request(workItemApi(repository, `workItems/${number}/updates`)),
    ]);
    const row = this.rowOf(item, repository, types);
    return {
      ...row, body: isMarkdown ? text : htmlToMarkdown(text), reactions: [],
      timeline: [
        ...comments.map((comment) => ({
          id: `comment:${comment.id}`, at: iso(comment.createdDate), author: personOf(comment.createdBy), kind: "comment", body: comment.format === "markdown" ? comment.text : htmlToMarkdown(comment.text),
          editedAt: comment.modifiedDate !== comment.createdDate ? iso(comment.modifiedDate) : null, url: row.url, thread: null,
          reactions: [], canEdit: comment.createdBy?.id === viewer.id && comment.format === "markdown",
        })),
        ...eventsOf(updates),
      ].sort((one, other) => one.at.localeCompare(other.at)),
      pullRequests: await this.linkedPullRequests(repository, item.relations ?? []),
      states: types.find(({ name }) => name === row.type)?.states ?? [], truncated: totalCount > comments.length,
      can: { comment: true, edit: true, editBody: isMarkdown, setState: true, label: true, assign: true },
    };
  }

  async linkedPullRequests(repository, relations) {
    const numbers = relations.flatMap(({ url }) => PULL_REQUEST_LINK.exec(url)?.[2] ?? []).slice(-LINKED_MAX);
    // A pull request of a repository this account cannot see is left out rather than failing the page.
    const found = await Promise.all(numbers.map((number) => this.azure.request(`${organizationUrl(repository.organization)}/_apis/git/pullrequests/${number}`).catch((error) => { if (["no-access", "not-found"].includes(error.reason)) return null; throw error; })));
    return found.filter(Boolean).map((pull) => ({
      number: pull.pullRequestId, title: pull.title, state: PULL_REQUEST_STATE[pull.status] ?? (pull.isDraft ? "draft" : "open"), repository: `${repository.organization}/${pull.repository.project.name}/${pull.repository.name}`,
      url: `${organizationUrl(repository.organization)}/${encodeURIComponent(pull.repository.project.name)}/_git/${encodeURIComponent(pull.repository.name)}/pullrequest/${pull.pullRequestId}`,
    }));
  }

  async people(repository, text) {
    if (!text.trim()) {
      const team = await this.azure.request(`${organizationUrl(repository.organization)}/_apis/projects/${encodeURIComponent(repository.project)}`);
      const { value } = await this.azure.request(`${organizationUrl(repository.organization)}/_apis/projects/${encodeURIComponent(repository.project)}/teams/${team.defaultTeam.id}/members?$top=100`);
      return value.map(({ identity }) => personOf(identity));
    }
    const { results } = await this.azure.request(`${organizationUrl(repository.organization)}/_apis/IdentityPicker/Identities`, {
      method: "POST", version: "api-version=7.1-preview.1",
      body: { query: text.trim(), identityTypes: ["user", "group"], operationScopes: ["ims", "source"], properties: ["DisplayName", "Mail", "SignInAddress"], options: { MinResults: 5, MaxResults: 40 } },
    });
    // Someone never seen by this organisation has no id there yet, and cannot be picked.
    return results.flatMap(({ identities }) => identities).filter(({ localId }) => localId).map(({ localId, displayName, signInAddress, mail, entityType }) => ({ id: localId, login: signInAddress ?? mail ?? displayName, name: displayName, avatarUrl: null, kind: entityType === "Group" ? "team" : "person" }));
  }

  async candidates(repository, text) {
    const [people, { value: tags }, types] = await Promise.all([this.people(repository, text), this.azure.request(workItemApi(repository, "tags")), this.types(repository)]);
    const names = types.map(({ name }) => name);
    return { people, labels: tags.map(({ name }) => ({ name, color: null, description: null })), issueTypes: [...USUAL_TYPES.filter((name) => names.includes(name)), ...["Feature", "Epic"].filter((name) => names.includes(name))] };
  }

  /** Assignees are named by sign-in address in a work item, by id everywhere else here. */
  async addressOf(repository, id) {
    const { value } = await this.azure.request(`https://vssps.dev.azure.com/${encodeURIComponent(repository.organization)}/_apis/identities?identityIds=${encodeURIComponent(id)}`);
    const address = value?.[0]?.properties?.Account?.$value;
    if (!address) throw new ForgeProblem("not-found", "Azure DevOps ne connaît pas cette personne.");
    return address;
  }

  write(repository, path, method, operations) {
    return this.azure.request(workItemApi(repository, path), { method, body: operations, contentType: "application/json-patch+json" });
  }

  async create(repository, { title, body = "", labels = [], assignees = [], type }) {
    const kind = type ?? await this.usualType(repository);
    if (assignees.length > 1) throw unsupported("Un work item n'a qu'une personne assignée.");
    const field = kind === "Bug" ? BODY_FIELDS[0] : BODY_FIELDS[1];
    const { id } = await this.write(repository, `workitems/$${encodeURIComponent(kind)}`, "POST", [
      set("System.Title", title), ...(body ? [set(field, body), { op: "add", path: `/multilineFieldsFormat/${field}`, value: "Markdown" }] : []),
      ...(labels.length > 0 ? [set("System.Tags", labels.join("; "))] : []), ...(assignees.length > 0 ? [set("System.AssignedTo", await this.addressOf(repository, assignees[0]))] : []),
    ]);
    return { number: id, url: workItemUrl(repository, id) };
  }

  async usualType(repository) {
    const names = (await this.types(repository)).map(({ name }) => name);
    const usual = USUAL_TYPES.find((name) => names.includes(name));
    if (!usual) throw unsupported("Choisis le type de work item à créer.");
    return usual;
  }

  async comment(repository, number, { body }) {
    await this.azure.request(workItemApi(repository, `workItems/${number}/comments?format=markdown`), { method: "POST", body: { text: body }, version: COMMENTS });
  }

  react() { throw unsupported("Les réactions d'un work item se mettent dans Azure DevOps."); }

  async editComment(repository, number, { comment, body }) {
    const id = /^comment:(\d+)$/.exec(comment ?? "")?.[1];
    if (!id) throw new ForgeProblem("not-found", "Ce commentaire n'existe plus.");
    await this.azure.request(workItemApi(repository, `workItems/${number}/comments/${id}?format=markdown`), { method: "PATCH", body: { text: body }, version: COMMENTS });
  }

  async edit(repository, number, { title, body, addLabels = [], removeLabels = [], addAssignees = [], removeAssignees = [] }) {
    const { item, field, isMarkdown } = await this.read(repository, number);
    if (body !== undefined && !isMarkdown) throw unsupported("Ce work item est rédigé en HTML : l'enregistrer en Markdown perdrait sa mise en forme. Modifie-le dans Azure DevOps.");
    if (addAssignees.length > 1) throw unsupported("Un work item n'a qu'une personne assignée.");
    const tags = tagsOf(item.fields["System.Tags"]);
    const assigned = item.fields["System.AssignedTo"]?.id;
    const operations = [
      // Refused when someone changed the work item in between, instead of undoing their change.
      { op: "test", path: "/rev", value: item.rev },
      ...(title !== undefined ? [set("System.Title", title)] : []),
      ...(body !== undefined ? [set(field, body), { op: "add", path: `/multilineFieldsFormat/${field}`, value: "Markdown" }] : []),
      // On tags, "add" keeps the ones already there: only "replace" can remove one, and it needs some to exist.
      ...(addLabels.length + removeLabels.length > 0 ? [{ ...set("System.Tags", [...new Set([...tags.filter((tag) => !removeLabels.includes(tag)), ...addLabels])].join("; ")), op: tags.length > 0 ? "replace" : "add" }] : []),
      ...(addAssignees.length > 0 ? [set("System.AssignedTo", await this.addressOf(repository, addAssignees[0]))] : removeAssignees.includes(assigned) ? [set("System.AssignedTo", "")] : []),
    ];
    if (operations.length > 1) await this.write(repository, `workitems/${number}`, "PATCH", operations);
  }

  async setState(repository, number, { state }) {
    await this.write(repository, `workitems/${number}`, "PATCH", [set("System.State", state)]);
  }
}

const set = (field, value) => ({ op: "add", path: `/fields/${field}`, value });

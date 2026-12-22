// Every repository of the projects, whatever its host: one question asked to each, one answer.

import { AzureDevOps, parseAzureRemote } from "./azure.js";
import { AzureIssues } from "./azure-issues.js";
import { AzurePullRequests } from "./azure-pulls.js";
import { CheckoutPulls } from "./checkout-pull.js";
import { GitHub } from "./github.js";
import { GitHubIssues } from "./github-issues.js";
import { GitHubPullRequests } from "./github-pulls.js";
import { ForgeProblem, problemOf } from "./problem.js";
import { Reads } from "./reads.js";

const LIST_MS = 30 * 1000;
const ITEM_MS = 20 * 1000;
const DIFF_MS = 5 * 60 * 1000;
const PATIENCE_MS = 4000;
const LIMIT = 50;
const LIMIT_MAX = 100;

const HOST_NAMES = { gitlab: "GitLab", other: "Cet hébergeur" };

function hostedAt({ host, owner, name, url }) {
  if (host === "github") return { host, owner, name, repository: `${owner}/${name}`, url: `https://github.com/${owner}/${name}` };
  const azure = host === "azure" ? parseAzureRemote(url) : null;
  if (!azure) return null;
  const { organization, project } = azure;
  return { host, ...azure, repository: `${organization}/${project}/${azure.name}`, url: `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(azure.name)}` };
}

export class Forge {
  constructor({ projects, onMoved = () => {}, fetch, patienceMs = PATIENCE_MS }) {
    const github = new GitHub();
    const azure = new AzureDevOps({ fetch });
    Object.assign(this, { projects, onMoved, patienceMs, reads: new Reads(), checkoutPulls: new CheckoutPulls(github) });
    this.hosts = {
      github: { pulls: new GitHubPullRequests(github), issues: new GitHubIssues(github) },
      azure: { pulls: new AzurePullRequests(azure), issues: new AzureIssues(azure) },
    };
  }

  /** Several projects may be checkouts of one repository: it is asked once, for all of them. */
  repositories(only = null) {
    const found = new Map();
    const problems = [];
    for (const { id, folder, repository, hidden } of this.projects()) {
      if (!repository || (only ? !only.includes(id) : hidden)) continue;
      const hosted = hostedAt(repository);
      if (!hosted) {
        const label = `${repository.owner}/${repository.name}`;
        problems.push({ reason: "unsupported", message: `${HOST_NAMES[repository.host] ?? repository.host} n'est pas pris en charge : seuls GitHub et Azure DevOps le sont.`, projects: [id], repository: label });
        continue;
      }
      const key = `${hosted.host}:${hosted.repository.toLowerCase()}`;
      const known = found.get(key);
      if (known) known.projects.push(id);
      else found.set(key, { ...hosted, key, folder, projects: [id] });
    }
    return { repositories: [...found.values()], problems };
  }

  describe() {
    const { repositories, problems } = this.repositories();
    return { repositories: repositories.map(({ projects, host, repository, url }) => ({ projects, host, repository, url })), problems };
  }

  async list(kind, { projects = null, refresh = false, limit = LIMIT, patienceMs = this.patienceMs, ...filters }) {
    const { repositories, problems: unsupportedOnes } = this.repositories(projects);
    if (repositories.length === 0) throw new Error(unsupportedOnes[0]?.message ?? (projects ? "Ce projet n'a pas de dépôt distant." : "Aucun projet n'a de dépôt GitHub ou Azure DevOps."));
    const asked = { ...filters, limit: Math.min(Math.max(1, limit), LIMIT_MAX) };
    const readings = [];
    const startHost = async (host) => {
      const own = repositories.filter((repository) => repository.host === host);
      if (own.length === 0) return;
      const pending = { repositories: own, answer: null };
      readings.push(pending);
      const groups = await this.hosts[host][kind].list(own, asked);
      readings.splice(readings.indexOf(pending), 1);
      await Promise.all(groups.map(async (group) => {
        const reading = { repositories: group.repositories, answer: null };
        readings.push(reading);
        reading.answer = await this.readGroup(kind, group, asked, refresh);
      }));
    };
    const allRead = Promise.all(Object.keys(this.hosts).map(startHost));
    await this.waitAtMost(allRead, patienceMs);
    const answered = readings.filter(({ answer }) => answer).map(({ answer }) => answer);
    const late = readings.filter(({ answer }) => !answer);
    if (late.length > 0) allRead.then(() => this.onMoved());
    const rows = answered.flatMap((answer) => answer.rows);
    const problems = [...answered.flatMap((answer) => answer.problems), ...unsupportedOnes];
    const hasReadSomething = late.length > 0 || answered.some((answer) => answer.hasRead);
    if (!hasReadSomething) throw new Error([...new Set(problems.map(({ message }) => message))].join("\n"));
    const by = filters.sort === "created" ? "createdAt" : "updatedAt";
    return {
      rows: rows.sort((one, other) => other[by].localeCompare(one[by])), problems, waitingFor: late.flatMap((group) => group.repositories.map(({ repository }) => repository)),
      hasMore: answered.some((answer) => answer.hasMore), readAt: new Date().toISOString(),
    };
  }

  /**
   * Never rejects: a group that fails says why for each of its repositories. The failure is kept as
   * long as an answer, or a view told that a slow host has answered would start waiting for it again.
   */
  readGroup(kind, { repositories, load }, asked, refresh) {
    const key = `list/${kind}/${repositories.map((repository) => `${repository.key}@${repository.projects}`).join()}/${JSON.stringify(asked)}`;
    const answer = () => load().then(
      (read) => ({ ...read, hasRead: read.problems.length < repositories.length }),
      (error) => ({ rows: [], problems: repositories.map((repository) => problemOf(error, repository)), hasMore: false, hasRead: false }),
    );
    return this.reads.read(key, LIST_MS, answer, { refresh });
  }

  waitAtMost(work, patienceMs) {
    let timer;
    const patience = new Promise((resolve) => { timer = setTimeout(resolve, patienceMs); });
    return Promise.race([work, patience]).finally(() => clearTimeout(timer));
  }

  repositoryOf(project) {
    const { repositories, problems } = this.repositories([project]);
    if (repositories.length === 0) throw new ForgeProblem("unsupported", problems[0]?.message ?? "Ce projet n'a pas de dépôt distant.");
    return repositories[0];
  }

  /** One item's `part` ("detail", "activity", "diff"…), as its host tells it. */
  read(kind, part, { project, number, refresh = false }, argument) {
    const repository = this.repositoryOf(project);
    const key = `${repository.key}/${project}/${kind}/${part}/${number ?? ""}/${JSON.stringify(argument ?? null)}`;
    return this.reads.read(key, part === "diff" ? DIFF_MS : ITEM_MS, () => this.hosts[repository.host][kind][part](repository, ...(number === undefined ? [] : [number]), argument), { refresh });
  }

  async write(kind, action, { project, number, ...change }) {
    const repository = this.repositoryOf(project);
    try {
      return await this.hosts[repository.host][kind][action](repository, ...(number === undefined ? [] : [number]), change) ?? null;
    } finally {
      // Even refused half way, a write may have changed something.
      this.reads.forget((key) => key.startsWith("list/") || key.startsWith(`${repository.key}/`));
      this.onMoved();
    }
  }

  refresh(project = null) {
    const own = project ? this.repositoryOf(project).key : null;
    this.reads.forget((key) => own === null || key.startsWith("list/") || key.startsWith(`${own}/`));
  }
}

/** The one Forge of an engine: views and the engine's own rounds share what was read. */
export function forgeOf(engine) {
  engine.forge ??= new Forge({ projects: () => engine.projects.list(), onMoved: () => engine.topics.moved("forge") });
  return engine.forge;
}

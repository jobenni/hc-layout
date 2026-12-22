// The state of the threads' pull requests, asked again every few minutes whether a view looks or not, so
// that a merge settles its thread. One question per repository, whatever its number of threads.

const HOSTS = new Set(["github", "azure"]);
const ENDED = new Set(["merged", "closed"]);
const LINKS_EVERY_MS = 15 * 60 * 1000;
const PATIENCE_MS = 45000;
const LISTED = 100;

export const refOf = ({ number, title, url, state, checks }, known = null) => ({ number, title, url, state, checks: checks ?? (known?.number === number ? known.checks : "none") });

export class PullRounds {
  linksReadAt = 0;

  /** forge() → Forge. */
  constructor({ threads, projects, forge, now = Date.now, problem = () => {} }) {
    Object.assign(this, { threads, projects, forge, now, problem });
  }

  isHosted(project) {
    return HOSTS.has(this.projects.get(project).repository?.host);
  }

  async round() {
    const open = this.threads.list().filter(({ settledAt }) => !settledAt).map((thread) => ({ ...thread, project: thread.movedFrom ?? thread.project }));
    await this.readPullRequests(open.filter(({ branch, project }) => branch && this.isHosted(project)));
    if (this.now() - this.linksReadAt < LINKS_EVERY_MS) return;
    this.linksReadAt = this.now();
    for (const field of ["issues", "linkedPullRequests"]) await this.readLinks(field, open);
  }

  async readPullRequests(threads) {
    const checkouts = new Map(threads.map(({ project, folder, branch }) => [`${folder}\n${branch}`, { project, folder, branch }]));
    if (checkouts.size === 0) return;
    const rows = await this.mine([...new Set([...checkouts.values()].map(({ project }) => project))]);
    for (const checkout of checkouts.values()) {
      const known = this.threads.pullRequestOf(checkout);
      const own = rows.filter(({ projects, headBranch, baseBranch }) => projects.includes(checkout.project) && headBranch === checkout.branch && headBranch !== baseBranch);
      const row = own.find(({ state }) => !ENDED.has(state)) ?? own[0];
      if (row) this.threads.knowPullRequest(checkout, refOf(row, known));
      else if (known && !ENDED.has(known.state)) await this.readOne(checkout, known.number);
    }
  }

  /** The person's own pull requests, newest first, each with every project that holds its repository. */
  async mine(projects) {
    const { repositories } = this.forge().describe();
    const holders = new Map(repositories.map((repository) => [repository.repository, repository.projects]));
    const { rows } = await this.forge().list("pulls", { projects, state: "all", involvement: "mine", limit: LISTED, patienceMs: PATIENCE_MS });
    return rows.map((row) => ({ ...row, projects: holders.get(row.repository) ?? [row.project] }));
  }

  async readOne(checkout, number) {
    try {
      this.threads.knowPullRequest(checkout, refOf(await this.forge().read("pulls", "detail", { project: checkout.project, number })));
    } catch (error) {
      this.problem(error, `pull request ${number}`);
    }
  }

  async readLinks(field, threads) {
    const links = new Map(threads.flatMap(({ [field]: items }) => items).filter(({ state }) => !ENDED.has(state)).map((item) => [`${item.project}#${item.number}`, item]));
    for (const { project, number } of links.values()) {
      try {
        await this.threads.linkRead(field, await this.linked(field, { project, number }));
      } catch (error) {
        this.problem(error, `${field} ${number}`);
      }
    }
  }

  async linked(field, { project, number }) {
    if (field === "linkedPullRequests") return { project, ...refOf(await this.forge().read("pulls", "detail", { project, number })) };
    const { title, url, state } = await this.forge().read("issues", "detail", { project, number });
    return { project, number, title, url, state };
  }

  /** The pull request of a thread's branch, asked now when it is not known. */
  async numberFor({ project, folder, branch }) {
    if (!branch) throw new Error("Ce thread n'est sur aucune branche");
    if (!this.isHosted(project)) throw new Error("Ce projet n'est ni sur GitHub ni sur Azure DevOps");
    const known = this.threads.pullRequestOf({ folder, branch });
    if (known && !ENDED.has(known.state)) return known.number;
    await this.readPullRequests([{ project, folder, branch }]);
    const found = this.threads.pullRequestOf({ folder, branch }) ?? (this.projects.get(project).repository.host === "github" ? await this.forge().checkoutPulls.read({ projectFolder: this.projects.get(project).folder, folder }) : null);
    if (!found) throw new Error(`Aucune pull request pour la branche ${branch}`);
    return found.number;
  }

  /** The commit a merged pull request ended on, null when the branch has none merged. */
  async mergedHead({ project, folder, branch }) {
    if (!this.isHosted(project)) return null;
    const known = this.threads.pullRequestOf({ folder, branch });
    if (known?.state !== "merged") return null;
    return (await this.forge().read("pulls", "detail", { project, number: known.number })).headSha;
  }
}

// Which pull request or issue a web address names, among the repositories of the projects. No host call here.

/** @typedef {import("../engine/protocol.d.ts").Project} Project */

const GITHUB = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)(?:[/?#]|$)/i;
const AZURE_PULL = /^https:\/\/dev\.azure\.com\/(.+?)\/_git\/([^/?#]+)\/pullrequest\/(\d+)(?:[/?#]|$)/i;
const AZURE_ITEM = /^https:\/\/dev\.azure\.com\/(.+?)\/_workitems\/edit\/(\d+)(?:[/?#]|$)/i;

const plain = (text) => decodeURIComponent(text).toLowerCase();

/**
 * @param {Project[]} projects
 * @returns {{ kind: "pull" | "issue", project: string, number: number, url: string, repository: string, host: "github" | "azure" } | null}
 */
export function forgeTarget(url, projects) {
  const found = (host, isIt, kind, number) => {
    const project = projects.find(({ repository }) => repository?.host === host && isIt(repository));
    return project ? { kind, project: project.id, number: Number(number), url, repository: `${project.repository.owner}/${project.repository.name}`, host } : null;
  };
  const [, name, path, onGithub] = GITHUB.exec(url) ?? [];
  if (name) return found("github", (one) => plain(`${one.owner}/${one.name}`) === plain(name), path.toLowerCase() === "pull" ? "pull" : "issue", onGithub);
  const [, owner, repository, pull] = AZURE_PULL.exec(url) ?? [];
  if (pull) return found("azure", (one) => plain(one.owner) === plain(owner) && plain(one.name) === plain(repository), "pull", pull);
  const [, place, item] = AZURE_ITEM.exec(url) ?? [];
  return item ? found("azure", (one) => plain(one.owner) === plain(place), "issue", item) : null;
}

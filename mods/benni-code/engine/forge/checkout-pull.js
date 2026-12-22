// The pull request of the branch a folder is on, asked and opened with the account of its project, like the
// rest of forge/. gh runs in that folder: it alone knows which remote the branch is compared with.

import { gitHubProblem } from "./github.js";

const checkState = (checks) => {
  if (checks.length === 0) return "none";
  const verdicts = checks.map((check) => check.conclusion || check.state || check.status);
  if (verdicts.some((verdict) => /FAIL|ERROR|CANCELLED|TIMED_OUT|ACTION_REQUIRED/.test(verdict))) return "failing";
  return verdicts.some((verdict) => /PENDING|QUEUED|IN_PROGRESS|EXPECTED|WAITING/.test(verdict)) ? "pending" : "passing";
};

export const pullRequestRef = ({ number, title, url, state, isDraft, statusCheckRollup }) => ({
  number, title, url, state: state === "OPEN" ? (isDraft ? "draft" : "open") : state.toLowerCase(), checks: checkState(statusCheckRollup ?? []),
});

export class CheckoutPulls {
  constructor(github) {
    this.github = github;
  }

  /** Null only when GitHub says that the branch has none; anything else that fails throws. */
  async read({ projectFolder, folder }) {
    const result = await this.github.gh(projectFolder, ["pr", "view", "--json", "number,title,url,state,isDraft,statusCheckRollup"], "", { cwd: folder });
    if (result.code === 0) return pullRequestRef(JSON.parse(result.stdout));
    if (/no pull requests found/i.test(result.stderr)) return null;
    throw gitHubProblem(result);
  }

  /** → its address. */
  async create({ projectFolder, folder }, { title, body = "", draft, base }) {
    const result = await this.github.gh(projectFolder, ["pr", "create", "--title", title, "--body-file", "-", ...(base ? ["--base", base] : []), ...(draft ? ["--draft"] : [])], body, { cwd: folder });
    if (result.code !== 0) throw gitHubProblem(result);
    return result.stdout.trim();
  }
}

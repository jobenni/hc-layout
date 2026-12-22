// GitHub through gh. The account is the one of the project's folder: its mise environment may set
// GH_TOKEN. gh runs in the home folder, so it never acts on a checkout, but for checkout-pull.js.

import { homedir } from "node:os";
import { command } from "./command.js";
import { ForgeProblem } from "./problem.js";

const ACCOUNT_MS = 10 * 60 * 1000;
// Measured on 14 repositories: requests of 2 answer in half the time of requests of 4.
const REPOSITORIES_PER_REQUEST = 2;

const NOT_INSTALLED = "L'outil gh n'est pas installé : lance `brew install gh`, puis `gh auth login`.";
const SIGNED_OUT = "GitHub : aucun compte connecté. Lance `gh auth login`.";

/** GitHub's words, turned into a reason. */
export function gitHubProblem({ code, stderr, message = stderr }) {
  if (code === "missing") return new ForgeProblem("missing-tool", NOT_INSTALLED);
  if (code === "late") return new ForgeProblem("failed", "GitHub n'a pas répondu à temps.");
  if (code === 4 || /gh auth login|HTTP 401|Bad credentials/i.test(message)) return new ForgeProblem("signed-out", SIGNED_OUT);
  if (/rate limit/i.test(message)) return new ForgeProblem("rate-limited", "GitHub limite les requêtes de ce compte : réessaie dans quelques minutes.");
  if (/error connecting to|could not resolve host|no such host|dial tcp/i.test(message)) return new ForgeProblem("failed", "GitHub est injoignable : vérifie la connexion.");
  const words = message.replace(/^gh: /gm, "").trim().split("\n")[0];
  if (/HTTP 404|Could not resolve to/i.test(message)) return new ForgeProblem("not-found", `GitHub ne trouve pas cet élément, ou ce compte ne le voit pas (${words}).`);
  return new ForgeProblem("failed", `GitHub a refusé : ${words || "erreur inconnue"}`);
}

/** What GitHub says in the body of a refused REST call; gh prints it on stdout, and a summary on stderr. */
function restMessage(stdout) {
  try {
    const { message, errors } = JSON.parse(stdout);
    const details = (Array.isArray(errors) ? errors : []).map((error) => (typeof error === "string" ? error : error.message)).filter(Boolean);
    return [message, ...details].filter(Boolean).join(" : ");
  } catch {
    return "";
  }
}

export class GitHub {
  constructor() {
    this.accounts = new Map();
  }

  /** The GH_TOKEN of a folder; "" when gh's own active account applies. Kept in memory only. */
  accountOf(folder) {
    const known = this.accounts.get(folder);
    if (known && (known.isRenewing || known.expiresAt > Date.now())) return known.token;
    const token = this.askAccount(folder);
    // mise can take seconds: a known account keeps serving while it is checked again.
    this.accounts.set(folder, { token: known?.token ?? token, expiresAt: Date.now() + ACCOUNT_MS, isRenewing: true });
    const keep = () => this.accounts.set(folder, { token, expiresAt: Date.now() + ACCOUNT_MS, isRenewing: false });
    token.then(keep, () => this.accounts.delete(folder));
    return this.accounts.get(folder).token;
  }

  async askAccount(folder) {
    const { code, stdout } = await command("mise", ["env", "--json", "-C", folder], { cwd: homedir(), timeout: 15000 });
    if (code === "missing") return process.env.GH_TOKEN ?? "";
    return code === 0 ? JSON.parse(stdout).GH_TOKEN ?? "" : "";
  }

  /** folder: whose account it is. */
  async gh(folder, args, input, { cwd = homedir() } = {}) {
    const { GH_TOKEN: _launchFolderToken, GITHUB_TOKEN: _launchFolderFallback, ...env } = process.env;
    const token = await this.accountOf(folder);
    return command("gh", args, { cwd, env: { ...env, ...(token ? { GH_TOKEN: token } : {}), GH_PROMPT_DISABLED: "1", NO_COLOR: "1" }, input });
  }

  async run(folder, args, input) {
    const result = await this.gh(folder, args, input);
    if (result.code !== 0) throw gitHubProblem(result);
    return result.stdout;
  }

  /** → { data, errors }: a query over several repositories answers for those it can read. */
  async graphqlPartial(folder, query, variables = {}) {
    const result = await this.gh(folder, ["api", "graphql", "--input", "-"], JSON.stringify({ query, variables }));
    let answer = null;
    try { answer = JSON.parse(result.stdout); } catch { /* not an answer: the exit code below tells why */ }
    if (!answer?.data) throw gitHubProblem({ ...result, message: answer?.errors?.[0]?.message ?? result.stderr });
    return { data: answer.data, errors: answer.errors ?? [] };
  }

  async graphql(folder, query, variables) {
    const { data, errors } = await this.graphqlPartial(folder, query, variables);
    if (errors.length > 0) throw gitHubProblem({ code: 1, stderr: errors[0].message });
    return data;
  }

  async rest(folder, method, path, body) {
    const result = await this.gh(folder, ["api", "--method", method, path, ...(body === undefined ? [] : ["--input", "-"])], body === undefined ? "" : JSON.stringify(body));
    if (result.code !== 0) throw gitHubProblem({ ...result, message: [restMessage(result.stdout), result.stderr].filter(Boolean).join("\n") });
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
}

export const ACTOR = "fragment Actor on Actor { __typename login avatarUrl ... on User { name } }";

export const personOf = (actor) => (actor ? {
  id: actor.login ?? `team:${actor.slug}`, login: actor.login ?? actor.slug, name: actor.name || actor.login || actor.slug, avatarUrl: actor.avatarUrl ?? null,
  kind: actor.__typename === "Bot" ? "bot" : actor.__typename === "Team" ? "team" : "person",
} : null);

/** Selected on anything that takes reactions; `reactionsOf` reads it. */
export const REACTIONS = "reactionGroups { content viewerHasReacted reactors { totalCount } }";
const REACTION_NAMES = { THUMBS_UP: "+1", THUMBS_DOWN: "-1", LAUGH: "laugh", HOORAY: "hooray", CONFUSED: "confused", HEART: "heart", ROCKET: "rocket", EYES: "eyes" };

export const reactionsOf = ({ reactionGroups }) => (reactionGroups ?? []).filter(({ reactors }) => reactors.totalCount > 0)
  .map(({ content, viewerHasReacted, reactors }) => ({ name: REACTION_NAMES[content] ?? content, count: reactors.totalCount, mine: viewerHasReacted }));

/** subject: the node id of a comment, a review, an issue or a pull request. */
export async function react(github, folder, subject, { reaction, on }) {
  const content = Object.keys(REACTION_NAMES).find((name) => REACTION_NAMES[name] === reaction);
  if (!content) throw new ForgeProblem("unsupported", "GitHub ne connaît pas cette réaction.");
  await github.graphql(folder, `mutation($subject: ID!, $content: ReactionContent!) { ${on ? "addReaction" : "removeReaction"}(input: { subjectId: $subject, content: $content }) { subject { id } } }`, { subject, content });
}

const COMMENT_EDITS = {
  IssueComment: ["updateIssueComment", "id"], PullRequestReviewComment: ["updatePullRequestReviewComment", "pullRequestReviewCommentId"], PullRequestReview: ["updatePullRequestReview", "pullRequestReviewId"],
};

export async function editComment(github, folder, comment, body) {
  const { node } = await github.graphql(folder, "query($id: ID!) { node(id: $id) { __typename } }", { id: comment });
  const [mutation, input] = COMMENT_EDITS[node?.__typename] ?? [];
  if (!mutation) throw new ForgeProblem("not-found", "Ce commentaire n'existe plus.");
  await github.graphql(folder, `mutation($id: ID!, $body: String!) { ${mutation}(input: { ${input}: $id, body: $body }) { clientMutationId } }`, { id: comment, body });
}

export const labelOf = ({ name, color, description }) => ({ name, color: color ? `#${color}` : null, description: description || null });

/** Search words typed by the person: qualifiers that would leave the asked repository are dropped. */
export const searchWords = (text = "") => text.split(/\s+/).filter((word) => word && !/^-?(repo|org|user):/i.test(word)).join(" ");
export const quoted = (value) => `"${value.replaceAll('"', "")}"`;

/**
 * One search per repository in as few requests as their accounts allow.
 * → [{ repositories, load: () => Promise<{ rows, problems, hasMore }> }]
 */
export async function searchEach(github, repositories, { qualifiers, limit, fields, fragments, toRow }) {
  const byAccount = new Map();
  const accounts = await Promise.all(repositories.map(({ folder }) => github.accountOf(folder)));
  for (const [index, repository] of repositories.entries()) byAccount.set(accounts[index], [...(byAccount.get(accounts[index]) ?? []), repository]);
  const groups = [...byAccount.values()].flatMap((own) => Array.from({ length: Math.ceil(own.length / REPOSITORIES_PER_REQUEST) }, (_, index) => own.slice(index * REPOSITORIES_PER_REQUEST, (index + 1) * REPOSITORIES_PER_REQUEST)));
  return groups.map((group) => ({ repositories: group, load: () => searchGroup(github, group, { qualifiers, limit, fields, fragments, toRow }) }));
}

async function searchGroup(github, group, { qualifiers, limit, fields, fragments, toRow }) {
  const parameters = group.flatMap((_, index) => [`$owner${index}:String!`, `$name${index}:String!`, `$search${index}:String!`]).join(" ");
  const parts = group.map((_, index) => `
    repository${index}: repository(owner: $owner${index}, name: $name${index}) { id }
    found${index}: search(type: ISSUE, first: $limit, query: $search${index}) { pageInfo { hasNextPage } nodes { ${fields} } }`);
  const variables = Object.fromEntries(group.flatMap(({ owner, name }, index) => [[`owner${index}`, owner], [`name${index}`, name], [`search${index}`, `repo:${owner}/${name} ${qualifiers}`]]));
  const { data } = await github.graphqlPartial(group[0].folder, `query($limit: Int! ${parameters}) { viewer { login } ${parts.join("")} } ${fragments}`, { limit, ...variables });
  const readable = group.map((repository, index) => ({ repository, found: data[`found${index}`], isVisible: Boolean(data[`repository${index}`]) }));
  return {
    rows: readable.flatMap(({ repository, found, isVisible }) => (isVisible && found ? found.nodes.filter((node) => node?.number).map((node) => toRow(node, repository)) : [])),
    problems: readable.filter(({ found, isVisible }) => !isVisible || !found).map(({ repository, isVisible }) => ({
      projects: repository.projects, repository: repository.repository,
      reason: isVisible ? "failed" : "no-access",
      message: isVisible ? `GitHub n'a pas répondu pour ${repository.repository}.` : `Le compte GitHub ${data.viewer.login} ne voit pas ${repository.repository} : change de compte pour ce dossier, ou demande l'accès.`,
    })),
    hasMore: readable.some(({ found }) => found?.pageInfo.hasNextPage),
  };
}

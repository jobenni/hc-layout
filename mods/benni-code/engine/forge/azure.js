// Azure DevOps over REST, with the token az hands out. The token stays in memory.

import { homedir } from "node:os";
import { command } from "./command.js";
import { ForgeProblem } from "./problem.js";

const RESOURCE = "499b84ac-1321-427f-aa17-267ca6975798";
const API = "api-version=7.1";
const EXPIRY_MARGIN_MS = 60 * 1000;
const RENEW_BEFORE_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 30000;

const NOT_INSTALLED = "L'outil az n'est pas installé : lance `brew install azure-cli`, puis `az login`.";
const SIGNED_OUT = "Azure DevOps : session absente ou expirée. Lance `az login`.";

const REMOTES = [
  /^https:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/?#]+)/,
  /^(?:ssh:\/\/)?[^@\s]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?[:/]v3\/([^/]+)\/([^/]+)\/([^/?#]+)/,
  /^https:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/?#]+)/,
];

export function parseAzureRemote(url) {
  for (const pattern of REMOTES) {
    const match = pattern.exec(url);
    if (!match) continue;
    const [organization, project, name] = match.slice(1).map(decodeURIComponent);
    return { organization, project, name: name.replace(/\.git$/, "") };
  }
  return null;
}

export class AzureDevOps {
  constructor({ fetch = globalThis.fetch } = {}) {
    this.fetch = fetch;
    this.token = null;
    this.viewers = new Map();
  }

  authorization() {
    const known = this.token;
    if (known && (known.isRenewing || known.renewAt > Date.now())) return known.value;
    const isUsable = known && known.expiresAt > Date.now();
    const asked = this.askToken();
    // az can take seconds: the token in hand keeps serving while the next one comes.
    const token = { value: isUsable ? known.value : asked.then(({ accessToken }) => accessToken), expiresAt: known?.expiresAt ?? 0, renewAt: 0, isRenewing: true };
    this.token = token;
    asked.then(
      ({ accessToken, expiresAt }) => { if (this.token === token) this.token = { value: Promise.resolve(accessToken), expiresAt, renewAt: expiresAt - RENEW_BEFORE_MS, isRenewing: false }; },
      () => { if (this.token === token) this.token = isUsable ? { ...known, renewAt: Date.now() + RETRY_MS } : null; },
    );
    return token.value;
  }

  async askToken() {
    const { code, stdout, stderr } = await command("az", ["account", "get-access-token", "--resource", RESOURCE, "--output", "json"], { cwd: homedir(), env: { ...process.env, AZURE_CORE_COLLECT_TELEMETRY: "0" }, timeout: 45000 });
    if (code === "missing") throw new ForgeProblem("missing-tool", NOT_INSTALLED);
    if (code === "late") throw new ForgeProblem("failed", "az n'a pas donné de jeton à temps.");
    if (code !== 0) throw new ForgeProblem("signed-out", /login|AADSTS|expired|refresh token/i.test(stderr) ? SIGNED_OUT : `${SIGNED_OUT} (${stderr.trim().split("\n").at(-1).slice(0, 200)})`);
    const { accessToken, expires_on: expiresOn } = JSON.parse(stdout);
    return { accessToken, expiresAt: expiresOn * 1000 - EXPIRY_MARGIN_MS };
  }

  async request(url, { method = "GET", body, contentType = "application/json", version = API, accept = "application/json" } = {}) {
    const headers = { Authorization: `Bearer ${await this.authorization()}`, Accept: accept, ...(body === undefined ? {} : { "Content-Type": contentType }) };
    let response;
    try {
      response = await this.fetch(`${url}${url.includes("?") ? "&" : "?"}${version}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch (error) {
      throw new ForgeProblem("failed", error.name === "TimeoutError" ? "Azure DevOps n'a pas répondu à temps." : "Azure DevOps est injoignable : vérifie la connexion.");
    }
    // A refused token gets a 401, or a redirection or page to sign in instead of an answer.
    if (response.status === 401 || response.status === 203 || (response.status >= 300 && response.status < 400)) {
      this.token = null;
      throw new ForgeProblem("signed-out", SIGNED_OUT);
    }
    if (accept !== "application/json" && response.ok) return Buffer.from(await response.arrayBuffer());
    const text = await response.text();
    let answer = null;
    try { answer = text ? JSON.parse(text) : null; } catch { /* an error page: the status below tells */ }
    if (response.ok) return answer;
    const message = answer?.message ?? `réponse ${response.status}`;
    if (response.status === 403) throw new ForgeProblem("no-access", `Azure DevOps refuse l'accès : ${message}`);
    if (response.status === 404) throw new ForgeProblem("not-found", `Azure DevOps ne trouve pas cet élément, ou ce compte ne le voit pas (${message}).`);
    if (response.status === 429) throw new ForgeProblem("rate-limited", "Azure DevOps limite les requêtes de ce compte : réessaie dans quelques minutes.");
    throw new ForgeProblem("failed", `Azure DevOps a refusé : ${message}`);
  }

  /** The signed-in account in an organisation: { id, name, login }. */
  viewer(organization) {
    if (!this.viewers.has(organization)) {
      const viewer = this.request(`${organizationUrl(organization)}/_apis/connectionData`, { version: "" }).then(({ authenticatedUser: user }) => ({ id: user.id, name: user.providerDisplayName, login: user.properties?.Account?.$value ?? user.providerDisplayName }));
      this.viewers.set(organization, viewer);
      viewer.catch(() => this.viewers.delete(organization));
    }
    return this.viewers.get(organization);
  }
}

const segment = encodeURIComponent;
export const organizationUrl = (organization) => `https://dev.azure.com/${segment(organization)}`;
export const projectUrl = ({ organization, project }) => `${organizationUrl(organization)}/${segment(project)}`;
export const repositoryUrl = (repository) => `${projectUrl(repository)}/_git/${segment(repository.name)}`;
export const repositoryApi = (repository) => `${projectUrl(repository)}/_apis/git/repositories/${segment(repository.name)}`;

export const personOf = (identity) => (identity ? {
  id: identity.id, login: identity.uniqueName ?? identity.displayName, name: identity.displayName ?? identity.uniqueName, avatarUrl: null, kind: identity.isContainer ? "team" : "person",
} : null);

export const iso = (date) => (date ? new Date(date).toISOString() : null);

/** Mentions are written with an id: @<5F…>. */
export const withNames = (text, identities) => {
  const names = new Map(identities.filter(Boolean).map(({ id, displayName }) => [id?.toLowerCase(), displayName]));
  return text.replace(/@<([0-9a-f-]{36})>/gi, (mention, id) => (names.has(id.toLowerCase()) ? `@${names.get(id.toLowerCase())}` : mention));
};

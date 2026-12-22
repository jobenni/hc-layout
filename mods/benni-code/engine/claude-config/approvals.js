// What Claude no longer asks: the "allow" rules of its settings files, for a project and a login. The files
// hold much more, secrets included: only these rules leave this module, what looks like a secret in them hidden.

import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { settingsFiles } from "./config-files.js";

const HIDDEN = "•••";
const SECRETS = [
  [/((?:bearer|basic|token)\s+)[^\s"')]+/gi, `$1${HIDDEN}`],
  [/(\b[\w-]*(?:token|secret|key|passw|pwd|auth|credential)[\w-]*["']?\s*[=:]\s*["']?)(?!\s|\*)[^\s"')]+/gi, `$1${HIDDEN}`],
  [/(--?(?:p|password|token|secret|api-key|user|u)[= ]+)(?!\*)[^\s"')]+/gi, `$1${HIDDEN}`],
  [/(:\/\/)[^\s/@]+@/g, `$1${HIDDEN}@`],
  [/\b(?:sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|xox[a-z]|AKIA|eyJ)[-_A-Za-z0-9.]{8,}/g, HIDDEN],
  [/(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{28,}/g, HIDDEN],
];

export const withoutSecrets = (rule) => SECRETS.reduce((text, [pattern, shown]) => text.replace(pattern, shown), rule);
const idOf = (scope, rule) => createHash("sha256").update(`${scope}\n${rule}`).digest("hex").slice(0, 16);

async function rulesOf(path) {
  const text = await readFile(path, "utf8").catch((error) => { if (error.code === "ENOENT") return "{}"; throw new Error(`Fichier illisible : ${path}`); });
  try {
    const settings = JSON.parse(text);
    return { text, settings, allow: (settings.permissions?.allow ?? []).filter((rule) => typeof rule === "string") };
  } catch {
    throw new Error(`Fichier illisible : ${path}`);
  }
}

/** place: { folder, configDir }. */
export async function listApprovals(place) {
  const lists = await Promise.all(Object.entries(settingsFiles(place)).map(async ([scope, path]) => (await rulesOf(path)).allow.map((rule) => ({ id: idOf(scope, rule), rule: withoutSecrets(rule), scope }))));
  return lists.flat();
}

export async function revokeApproval(place, id) {
  for (const [scope, path] of Object.entries(settingsFiles(place))) {
    const { text, settings, allow } = await rulesOf(path);
    if (!allow.some((rule) => idOf(scope, rule) === id)) continue;
    const kept = settings.permissions.allow.filter((rule) => idOf(scope, rule) !== id);
    return writeSettings(path, { ...settings, permissions: { ...settings.permissions, allow: kept } }, text);
  }
  throw new Error("Cette autorisation n'existe plus");
}

/** Written whole through a rename, where the file really is: it may be a link to the person's dotfiles. */
async function writeSettings(path, settings, before) {
  const real = await realpath(path);
  const indent = /^\{\r?\n([ \t]+)/.exec(before)?.[1] ?? 2;
  const draft = `${real}.${randomUUID()}.tmp`;
  await writeFile(draft, `${JSON.stringify(settings, null, indent)}\n`, { mode: (await stat(real)).mode & 0o777 });
  await rename(draft, real);
}

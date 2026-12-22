// Azure DevOps names the changed files but gives no diff: git makes it from both versions.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../run.js";
import { repositoryApi } from "./azure.js";

const FILES_WITH_PATCH = 100;
const READ_AT_ONCE = 8;
const BLOB_MAX = 1024 * 1024;
const NO_BLOB = /^0+$/;

const CHANGE = [[/\bdelete\b/, "removed"], [/\brename\b/, "renamed"], [/\badd\b|undelete/, "added"]];
const changeOf = (changeType) => CHANGE.find(([pattern]) => pattern.test(changeType))?.[1] ?? "modified";
const trimmed = (path) => path?.replace(/^\//, "") ?? null;

function entryOf({ item, changeType, sourceServerItem, originalPath }) {
  const change = changeOf(changeType);
  const path = trimmed(item.path ?? originalPath);
  const previousPath = change === "renamed" ? trimmed(sourceServerItem ?? originalPath) : null;
  return { path, previousPath, change, before: change === "added" ? null : item.originalObjectId ?? (change === "removed" ? item.objectId : null), after: change === "removed" ? null : item.objectId ?? null };
}

const countOf = (patch, sign) => patch.split("\n").filter((line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).length;

async function patchOf({ path, previousPath, change }, before, after, folder, index) {
  const [old, fresh] = [join(folder, `${index}-old`), join(folder, `${index}-new`)];
  await Promise.all([writeFile(old, before), writeFile(fresh, after)]);
  const printed = await run("git", ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", old, fresh], { cwd: folder, okCodes: [0, 1] });
  const from = printed.indexOf("\n@@ ");
  const hunks = from === -1 ? "" : printed.slice(from + 1);
  const header = [`diff --git a/${previousPath ?? path} b/${path}`, ...(change === "renamed" ? [`rename from ${previousPath}`, `rename to ${path}`] : []),
    ...(hunks ? [change === "added" ? "--- /dev/null" : `--- a/${previousPath ?? path}`, change === "removed" ? "+++ /dev/null" : `+++ b/${path}`] : [])];
  return { patch: `${header.join("\n")}\n${hunks}`, added: countOf(hunks, "+"), removed: countOf(hunks, "-") };
}

export async function azureDiff(azure, repository, number, { commit = null, path = null }) {
  const api = repositoryApi(repository);
  const entries = (commit ? await commitChanges(azure, api, commit) : await pullRequestChanges(azure, api, number))
    .filter(({ item }) => !item.isFolder && item.gitObjectType !== "tree").map(entryOf).filter((entry) => path === null || entry.path === path);

  const blob = (id) => (id && !NO_BLOB.test(id) ? azure.request(`${api}/blobs/${id}?$format=octetstream`, { accept: "application/octet-stream" }) : Buffer.alloc(0));
  const folder = await mkdtemp(join(tmpdir(), "benni-diff-"));
  try {
    const files = entries.map(({ path: own, previousPath, change }) => ({ path: own, previousPath, change, added: null, removed: null, patch: null, withheld: "not-read" }));
    const queue = [...entries.slice(0, FILES_WITH_PATCH).entries()];
    await Promise.all(Array.from({ length: READ_AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [index, entry] = next;
        const [before, after] = await Promise.all([blob(entry.before), blob(entry.after)]);
        if (before.includes(0) || after.includes(0)) files[index].withheld = "binary";
        else if (path === null && Math.max(before.length, after.length) > BLOB_MAX) files[index].withheld = "too-large";
        else Object.assign(files[index], await patchOf(entry, before, after, folder, index), { withheld: null });
      }
    }));
    return { files, hasMoreFiles: false };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function commitChanges(azure, api, commit) {
  return (await azure.request(`${api}/commits/${encodeURIComponent(commit)}/changes?top=2000`)).changes;
}

async function pullRequestChanges(azure, api, number) {
  const { value: iterations } = await azure.request(`${api}/pullRequests/${number}/iterations`);
  const last = iterations.at(-1);
  if (!last) return [];
  const changes = [];
  for (let skip = 0; ;) {
    const page = await azure.request(`${api}/pullRequests/${number}/iterations/${last.id}/changes?$top=2000&$skip=${skip}&$compareTo=0`);
    changes.push(...page.changeEntries);
    if (!page.nextTop || page.nextSkip <= skip) return changes;
    skip = page.nextSkip;
  }
}

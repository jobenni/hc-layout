// No request leaves this file: az is a fake on PATH and fetch a recorder.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { methods } from "../../mods/benni-code/engine/rpc/forge.js";
import { parseAzureRemote } from "../../mods/benni-code/engine/forge/azure.js";
import { htmlToMarkdown } from "../../mods/benni-code/engine/forge/html-markdown.js";
import { workItemQuery } from "../../mods/benni-code/engine/forge/azure-issues.js";

const bin = await mkdtemp(join(tmpdir(), "benni-az-"));
const AZ_CALLS = join(bin, "az-calls");
const putAz = async (script) => { await writeFile(join(bin, "az"), `#!/bin/sh\necho "$*" >> ${AZ_CALLS}\n${script}\n`); await chmod(join(bin, "az"), 0o700); };
const SIGNED_IN = `echo '{"accessToken":"jeton","expires_on":${Math.floor(Date.now() / 1000) + 3600}}'`;
const PATH = `${bin}:/usr/bin:/bin`;
const realFetch = globalThis.fetch;
process.env.PATH = PATH;
after(async () => { globalThis.fetch = realFetch; await rm(bin, { recursive: true, force: true }); });

const PROJECTS = [
  { id: "a1", folder: "/a1", repository: { host: "azure", owner: "org/Mon projet", name: "app", url: "git@ssh.dev.azure.com:v3/org/Mon%20projet/app" } },
  { id: "a2", folder: "/a2", repository: { host: "azure", owner: "org/Mon projet", name: "lib", url: "https://org@dev.azure.com/org/Mon%20projet/_git/lib" } },
];
const API = "https://dev.azure.com/org/Mon%20projet/_apis";
const REPOSITORY = `${API}/git/repositories/app`;
const ME = { id: "me", uniqueName: "moi@x", displayName: "Moi" };
const OTHER = { id: "ana", uniqueName: "ana@x", displayName: "Ana" };

let requests;
let rpc;
let routes;
const reply = (body, status = 200) => new Response(Buffer.isBuffer(body) ? body : JSON.stringify(body), { status });

beforeEach(async () => {
  requests = [];
  routes = [["/_apis/connectionData", { authenticatedUser: { id: "me", providerDisplayName: "Moi", properties: { Account: { $value: "moi@x" } } } }]];
  globalThis.fetch = async (url, { method, headers, body }) => {
    requests.push({ url: url.replace(/[?&]api-version=[^&]*/, ""), method, body: body === undefined ? null : JSON.parse(body), type: headers["Content-Type"] ?? null, authorization: headers.Authorization });
    const route = routes.find(([part, , wanted = "GET"]) => url.includes(part) && wanted === method);
    return route ? (route[1] instanceof Response ? route[1].clone() : reply(route[1])) : reply(method === "GET" ? { message: `non prévu : ${url}` } : {}, method === "GET" ? 404 : 200);
  };
  await writeFile(AZ_CALLS, "");
  await putAz(SIGNED_IN);
  rpc = methods({ projects: { list: () => PROJECTS }, topics: { moved: () => {} }, registerTopic: () => {} });
});

const pull = (change) => ({
  pullRequestId: 5, title: "PR", status: "active", isDraft: false, createdBy: OTHER, creationDate: "2026-12-01T00:00:00.123Z", sourceRefName: "refs/heads/feat/a", targetRefName: "refs/heads/main", mergeStatus: "succeeded",
  reviewers: [{ ...ME, vote: 0 }], repository: { defaultBranch: "refs/heads/main", project: { id: "pid" } }, lastMergeSourceCommit: { commitId: "abc" }, lastMergeTargetCommit: { commitId: "def" }, ...change,
});

test("every spelling of an Azure DevOps remote names the same repository", () => {
  const expected = { organization: "org", project: "Mon projet", name: "app" };
  for (const url of ["git@ssh.dev.azure.com:v3/org/Mon%20projet/app", "https://org@dev.azure.com/org/Mon%20projet/_git/app", "https://org.visualstudio.com/DefaultCollection/Mon%20projet/_git/app", "org@vs-ssh.visualstudio.com:v3/org/Mon%20projet/app"]) assert.deepEqual(parseAzureRemote(url), expected, url);
  assert.equal(parseAzureRemote("https://github.com/a/b"), null);
});

test("pull requests waiting for my review are asked by reviewer and shown as such", async () => {
  routes.push(["/repositories/app/pullrequests", { value: [pull({})] }], ["/repositories/lib/pullrequests", { value: [] }]);
  const { pullRequests, problems } = await rpc["forge.pulls"]({ involvement: "review", text: "a&b" });
  assert.deepEqual(problems, []);
  assert.deepEqual(pullRequests.map(({ number, repository, state, author, reviewRequested, mine, checks, headBranch }) => ({ number, repository, state, author: author.name, reviewRequested, mine, checks, headBranch })),
    [{ number: 5, repository: "org/Mon projet/app", state: "open", author: "Ana", reviewRequested: true, mine: false, checks: null, headBranch: "feat/a" }]);
  const { searchParams } = new URL(requests.find(({ url }) => url.includes("/app/pullrequests")).url);
  assert.deepEqual(["status", "reviewerId", "title"].map((name) => searchParams.get(`searchCriteria.${name}`)), ["active", "me", "a&b"]);
  assert.equal((await readFile(AZ_CALLS, "utf8")).trim().split("\n").length, 1, "one token serves every request");
});

test("a filter Azure DevOps does not have is said, not ignored", async () => {
  await assert.rejects(rpc["forge.pulls"]({ checks: "failing" }), /ne filtre pas/);
});

test("no session, no az or a refused token are reasons, never an empty list", async () => {
  await putAz("echo \"ERROR: Please run 'az login' to setup account.\" >&2; exit 1");
  await assert.rejects(rpc["forge.pulls"]({}), /session absente ou expirée. Lance `az login`/);
  process.env.PATH = "/nulle-part";
  try {
    await assert.rejects(rpc["forge.issues"]({}), /az n'est pas installé.*brew install azure-cli/);
  } finally {
    process.env.PATH = PATH;
  }
  await putAz(SIGNED_IN);
  globalThis.fetch = async () => new Response("<html>Sign in</html>", { status: 203 });
  rpc = methods({ projects: { list: () => PROJECTS }, topics: { moved: () => {} }, registerTopic: () => {} });
  await assert.rejects(rpc["forge.pulls"]({}), /az login/);
});

test("the detail tells what blocks, once per check, and the stack from branches", async () => {
  const policy = (id, name, status, settings = {}, context = null) => ({ evaluationId: name, status, context, configuration: { isBlocking: true, isEnabled: true, type: { id, displayName: name }, settings } });
  routes.push(["/repositories/app/pullrequests/5", pull({ status: "active", targetRefName: "refs/heads/base-feat" })], ["/statuses", { value: [{ id: 1, state: "failed", context: { genre: "ci", name: "tests" } }, { id: 2, state: "succeeded", context: { genre: "ci", name: "tests" } }] }],
    ["/labels", { value: [{ name: "urgent", active: true }] }], ["/repositories/app/pullrequests?", { value: [pull({}), pull({ pullRequestId: 4, sourceRefName: "refs/heads/base-feat" })] }],
    ["/policy/evaluations", { value: [policy("cbdc66da-9728-4af8-aada-9a5a32e4a226", "Status", "approved", { statusGenre: "ci", statusName: "tests" }), policy("0609b952-1397-4640-95ec-e00a01b2c241", "Build", "running", {}, { buildId: 9, buildDefinitionName: "CI" })] }]);
  const detail = await rpc["forge.pull"]({ project: "a1", number: 5 });
  assert.deepEqual(detail.checkRuns.map(({ id, name, outcome, required, hasLog }) => [id, name, outcome, required, hasLog]), [["build:9", "CI", "pending", true, true], ["status:2", "tests", "success", true, false]]);
  assert.equal(detail.checks, "pending");
  assert.equal(detail.blockedBy, "Requis avant la fusion : CI.");
  assert.deepEqual(detail.stackLayers.map(({ number, current }) => [number, current]), [[4, false], [5, true]]);
  assert.deepEqual(detail.actions, ["merge", "draft", "auto-merge", "close"]);
  assert.deepEqual(detail.labels.map(({ name }) => name), ["urgent"]);
});

test("the activity separates what the system wrote, line threads and general comments", async () => {
  const at = "2026-12-01T00:00:00Z";
  const comment = (id, content, commentType = "text") => ({ id, content, commentType, author: OTHER, publishedDate: at, lastContentUpdatedDate: at });
  routes.push(["/threads", { value: [
    { id: 1, publishedDate: at, comments: [comment(1, "Ana voted 10", "system")], identities: { 1: OTHER }, properties: { CodeReviewThreadType: { $value: "VoteUpdate" }, CodeReviewVoteResult: { $value: "10" }, CodeReviewVotedByIdentity: { $value: "1" } } },
    { id: 2, status: "fixed", comments: [comment(1, "Ici")], threadContext: { filePath: "/src/a.js", rightFileStart: { line: 3 }, rightFileEnd: { line: 5 } } },
    { id: 3, status: "active", comments: [comment(1, "Vois @<00000000-0000-0000-0000-00000000000A>")], identities: { 1: { id: "00000000-0000-0000-0000-00000000000a", displayName: "Zoé" } } },
  ] }], ["/commits", { value: [{ commitId: "c1", comment: "Titre\n\nCorps", author: { name: "Ana", email: "ana@x", date: at } }] }]);
  const { timeline, threads, commits } = await rpc["forge.pull.activity"]({ project: "a1", number: 5 });
  assert.deepEqual(timeline.map(({ kind, text, body }) => [kind, text ?? body ?? null]).sort(), [["comment", "Vois @Zoé"], ["commit", null], ["event", "a approuvé"], ["review", ""]]);
  assert.deepEqual(threads.map(({ id, path, line, startLine, resolved }) => [id, path, line, startLine, resolved]), [["2", "src/a.js", 5, 3, true], ["3", null, null, null, false]]);
  assert.deepEqual(commits.map(({ title, body }) => [title, body]), [["Titre", "Corps"]]);
});

test("a diff is made from both versions of each file", async () => {
  routes.push(["/iterations/2/changes", { changeEntries: [
    { changeType: "edit", item: { path: "/a.txt", objectId: "a2", originalObjectId: "a1" } }, { changeType: "add", item: { path: "/neuf.txt", objectId: "n1" } }, { changeType: "delete", item: { path: "/vieux.txt", originalObjectId: "v1" } },
    { changeType: "edit, rename", sourceServerItem: "/avant.txt", item: { path: "/après.txt", objectId: "a1", originalObjectId: "a1" } }, { changeType: "edit", item: { path: "/i.png", objectId: "bin", originalObjectId: "a1" } },
  ] }], ["/iterations", { value: [{ id: 1 }, { id: 2 }] }], ["/blobs/a1", reply(Buffer.from("un\ndeux\n"))], ["/blobs/a2", reply(Buffer.from("un\ntrois\n"))], ["/blobs/n1", reply(Buffer.from("neuf\n"))], ["/blobs/v1", reply(Buffer.from("vieux\n"))], ["/blobs/bin", reply(Buffer.from([1, 0, 2]))]);
  const { files } = await rpc["forge.pull.diff"]({ project: "a1", number: 5 });
  assert.equal(files[0].patch, "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,2 +1,2 @@\n un\n-deux\n+trois\n");
  assert.deepEqual(files.map(({ path, change, added, removed, withheld }) => [path, change, added, removed, withheld]), [["a.txt", "modified", 1, 1, null], ["neuf.txt", "added", 1, 0, null], ["vieux.txt", "removed", 0, 1, null], ["après.txt", "renamed", 0, 0, null], ["i.png", "modified", null, null, "binary"]]);
  assert.match(files[3].patch, /rename from avant\.txt\nrename to après\.txt/);
});

const P = { project: "a1", number: 5 };
const PULL = `${REPOSITORY}/pullRequests/5`;
const text = (content) => ({ comments: [{ parentCommentId: 0, content, commentType: "text" }], status: "active" });
const WRITES = [
  ["forge.pull.comment", { ...P, body: "Oui" }, [["POST", `${PULL}/threads`, text("Oui")]]],
  ["forge.pull.reply", { ...P, thread: "3", body: "Fait" }, [["POST", `${PULL}/threads/3/comments`, { parentCommentId: 1, content: "Fait", commentType: "text" }]]],
  ["forge.pull.resolve", { ...P, thread: "3", resolved: true }, [["PATCH", `${PULL}/threads/3`, { status: "fixed" }]]],
  ["forge.pull.review", { ...P, verdict: "approve", expectedHead: "abc", comments: [{ path: "a.js", line: 4, side: "old", body: "ici" }] }, [["POST", `${PULL}/threads`, { ...text("ici"), threadContext: { filePath: "/a.js", leftFileStart: { line: 4, offset: 1 }, leftFileEnd: { line: 4, offset: 1 } } }], ["PUT", `${PULL}/reviewers/me`, { id: "me", vote: 10 }]]],
  ["forge.pull.reviewers", { ...P, add: ["ana"], remove: ["bob"] }, [["PUT", `${PULL}/reviewers/ana`, { id: "ana", vote: 0 }], ["DELETE", `${PULL}/reviewers/bob`, null]]],
  ["forge.pull.labels", { ...P, add: ["bug"], remove: ["à faire"] }, [["POST", `${PULL}/labels`, { name: "bug" }], ["DELETE", `${PULL}/labels/%C3%A0%20faire`, null]]],
  ["forge.pull.edit", { ...P, body: "Texte", baseBranch: "dev" }, [["PATCH", `${REPOSITORY}/pullrequests/5`, { description: "Texte", targetRefName: "refs/heads/dev" }]]],
  ["forge.pull.act", { ...P, action: "merge", method: "squash", expectedHead: "abc", deleteBranch: true }, [["PATCH", `${REPOSITORY}/pullrequests/5`, { status: "completed", lastMergeSourceCommit: { commitId: "abc" }, completionOptions: { mergeStrategy: "squash", deleteSourceBranch: true } }]]],
  ["forge.pull.act", { ...P, action: "auto-merge", method: "merge", expectedHead: "abc" }, [["PATCH", `${REPOSITORY}/pullrequests/5`, { autoCompleteSetBy: { id: "me" }, completionOptions: { mergeStrategy: "noFastForward", deleteSourceBranch: false } }]]],
  ["forge.pull.act", { ...P, action: "draft" }, [["PATCH", `${REPOSITORY}/pullrequests/5`, { isDraft: true }]]],
  ["forge.pull.act", { ...P, action: "close" }, [["PATCH", `${REPOSITORY}/pullrequests/5`, { status: "abandoned" }]]],
  ["forge.pull.act", { ...P, action: "reopen" }, [["PATCH", `${REPOSITORY}/pullrequests/5`, { status: "active" }]]],
  ["forge.issue.comment", { ...P, body: "Vu" }, [["POST", `${API}/wit/workItems/5/comments?format=markdown`, { text: "Vu" }]]],
  ["forge.issue.setState", { ...P, state: "Done" }, [["PATCH", `${API}/wit/workitems/5`, [{ op: "add", path: "/fields/System.State", value: "Done" }]]]],
];

test("each write sends one exact request", async () => {
  routes.push(["/pullrequests/5", pull({})]);
  for (const [method, params, expected] of WRITES) {
    requests = [];
    await rpc[method](params);
    assert.deepEqual(requests.filter((request) => request.method !== "GET").map((request) => [request.method, request.url, request.body]), expected, `${method} ${params.action ?? ""}`);
    assert.ok(requests.every(({ authorization }) => authorization === "Bearer jeton"));
  }
});

test("a review or automatic merge of a branch that moved is refused before anything is written", async () => {
  routes.push(["/pullrequests/5", pull({ lastMergeSourceCommit: { commitId: "neuf" } })]);
  await assert.rejects(rpc["forge.pull.review"]({ ...P, verdict: "approve", expectedHead: "abc" }), /a changé depuis/);
  await assert.rejects(rpc["forge.pull.act"]({ ...P, action: "auto-merge", method: "squash", expectedHead: "abc" }), /a changé depuis/);
  await assert.rejects(rpc["forge.pull.act"]({ ...P, action: "update-branch", expectedHead: "abc" }), /ne met pas une branche à jour/);
  assert.ok(requests.every(({ method }) => method === "GET"));
});

const TYPES = { value: [{ name: "Bug", states: [{ name: "New", category: "Proposed" }, { name: "Done", category: "Completed" }] }] };
const workItem = (change, format) => ({ id: 5, rev: 3, multilineFieldsFormat: { "Microsoft.VSTS.TCM.ReproSteps": format }, fields: { "System.Title": "Panne", "System.State": "New", "System.WorkItemType": "Bug", "System.CreatedBy": OTHER, "System.CreatedDate": "2026-12-01T00:00:00Z", "System.ChangedDate": "2026-12-02T00:00:00Z", "System.Tags": "a; b", ...change } });

test("the work items of a project shared by two repositories come once", async () => {
  routes.push(["/workitemtypes", TYPES], ["/wiql", { workItems: [{ id: 5 }] }, "POST"], ["/workitemsbatch", { value: [workItem({}), null] }, "POST"]);
  const { issues } = await rpc["forge.issues"]({});
  assert.deepEqual(issues.map(({ number, state, stateName, type, labels }) => [number, state, stateName, type, labels.map(({ name }) => name)]), [[5, "open", "New", "Bug", ["a", "b"]]]);
});

test("what the person types stays inside its quotes in a work item query", () => {
  const query = workItemQuery({ text: "l'écran' OR 1=1", labels: ["d'accord"] }, [{ states: [{ name: "Done", closes: true }] }]);
  assert.match(query, /\[System\.Title\] CONTAINS 'l''écran'' OR 1=1'/);
  assert.match(query, /\[System\.Tags\] CONTAINS 'd''accord'/);
  assert.match(query, /\[System\.State\] NOT IN \('Done'\)/);
  assert.match(workItemQuery({ text: "#123" }, []), /\[System\.Id\] = 123/);
});

test("an HTML work item keeps its text; its tags change on the revision that was read", async () => {
  routes.push(["/workitems/5", workItem({ "Microsoft.VSTS.TCM.ReproSteps": "<b>gras</b>" }, "html")]);
  await assert.rejects(rpc["forge.issue.edit"]({ ...P, body: "x" }), /rédigé en HTML/);
  assert.ok(requests.every(({ method }) => method === "GET"));
  await rpc["forge.issue.edit"]({ ...P, addLabels: ["c"], removeLabels: ["a"] });
  const { body, type } = requests.at(-1);
  assert.deepEqual(body, [{ op: "test", path: "/rev", value: 3 }, { op: "replace", path: "/fields/System.Tags", value: "b; c" }]);
  assert.equal(type, "application/json-patch+json");
});

test("a new work item is written in Markdown, in the field its type shows", async () => {
  routes.push(["/workitemtypes", TYPES], ["/workitems/$Bug", { id: 77 }, "POST"]);
  assert.deepEqual(await rpc["forge.issue.create"]({ project: "a1", title: "Panne", body: "**Oui**", labels: ["a", "b"] }), { number: 77, url: "https://dev.azure.com/org/Mon%20projet/_workitems/edit/77" });
  const field = "Microsoft.VSTS.TCM.ReproSteps";
  assert.deepEqual(requests.at(-1).body.map(({ path, value }) => [path, value]), [["/fields/System.Title", "Panne"], [`/fields/${field}`, "**Oui**"], [`/multilineFieldsFormat/${field}`, "Markdown"], ["/fields/System.Tags", "a; b"]]);
});

test("a work item's HTML reads as Markdown", () => {
  assert.equal(htmlToMarkdown('<div>Un <b>gras</b> et <a href="https://x?a=1&amp;b=2">lien</a>&nbsp;!</div><ul><li>a</li><li>b<ol><li>c</li></ol></li></ul>'), "Un **gras** et [lien](https://x?a=1&b=2) !\n\n- a\n- b\n\n  1. c");
  assert.equal(htmlToMarkdown("<pre><code>a &lt; b\n  c</code></pre>"), "```\na < b\n  c\n```");
  assert.equal(htmlToMarkdown("1 < 2 <!-- caché --><b></b>&#233;"), "1 < 2 é");
});

test("a pull request is created towards the default branch, or the one asked", async () => {
  const { forgeOf } = await import("../../mods/benni-code/engine/forge/forge.js");
  const forge = forgeOf({ projects: { list: () => PROJECTS }, topics: { moved: () => {} } });
  routes.push(["/pullrequests", { pullRequestId: 8 }, "POST"], ["/repositories/app", { defaultBranch: "refs/heads/principale" }]);
  const { url } = await forge.write("pulls", "create", { project: "a1", title: "T", body: "B", headBranch: "feat/a", draft: true });
  assert.equal(url, "https://dev.azure.com/org/Mon%20projet/_git/app/pullrequest/8");
  await forge.write("pulls", "create", { project: "a1", title: "T", body: "B", headBranch: "feat/a", baseBranch: "dev" });
  assert.deepEqual(requests.filter(({ method }) => method === "POST").map(({ body }) => [body.sourceRefName, body.targetRefName, body.isDraft]), [["refs/heads/feat/a", "refs/heads/principale", true], ["refs/heads/feat/a", "refs/heads/dev", false]]);
});

test("a like, an edit and a branch that goes name exactly what they touch", async () => {
  routes.push(["/pullrequests/5", pull({ status: "completed" })], ["/refs", { value: [{ success: true }] }, "POST"]);
  await rpc["forge.pull.react"]({ ...P, comment: "3/2", reaction: "+1", on: true });
  await rpc["forge.pull.editComment"]({ ...P, comment: "3/2", body: "mieux" });
  await rpc["forge.issue.editComment"]({ ...P, comment: "comment:9", body: "mieux" });
  await rpc["forge.pull.deleteBranch"](P);
  assert.deepEqual(requests.filter(({ method }) => method !== "GET").map(({ method, url, body }) => [method, url, body]), [
    ["POST", `${PULL}/threads/3/comments/2/likes`, null], ["PATCH", `${PULL}/threads/3/comments/2`, { content: "mieux" }], ["PATCH", `${API}/wit/workItems/5/comments/9?format=markdown`, { text: "mieux" }],
    ["POST", `${REPOSITORY}/refs`, [{ name: "refs/heads/feat/a", oldObjectId: "abc", newObjectId: "0".repeat(40) }]],
  ]);
  await assert.rejects(rpc["forge.pull.react"]({ ...P, comment: "3/2", reaction: "heart", on: true }), /j'aime/);
  await assert.rejects(rpc["forge.pull.react"]({ ...P, comment: "../../x", reaction: "+1", on: true }), /commentaire/);
  await assert.rejects(rpc["forge.pull.viewedFiles"](P), /déjà vus/);
});

test("a branch whose pull request is open stays", async () => {
  routes.push(["/pullrequests/5", pull({})]);
  await assert.rejects(rpc["forge.pull.deleteBranch"](P), /encore ouverte/);
  assert.ok(requests.every(({ method }) => method === "GET"));
});

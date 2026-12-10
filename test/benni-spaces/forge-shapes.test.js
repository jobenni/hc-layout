import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { githubMergeState, githubThreads, adoMergeState, adoThreads } from "../../mods/benni-spaces/forge-shapes.js";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

test("a GitHub PR just pushed is undecided, then clean once GitHub has computed it", () => {
  const [justPushed] = fixture("github-pr-list-unknown.json");
  const [computed] = fixture("github-pr-list-mergeable.json");
  assert.equal(githubMergeState(justPushed.mergeable, justPushed.mergeStateStatus), "unknown");
  assert.equal(githubMergeState(computed.mergeable, computed.mergeStateStatus), "clean");
});

test("a GitHub PR that does not merge cleanly is conflicting", () => {
  assert.equal(githubMergeState("CONFLICTING", "DIRTY"), "conflicting");
  assert.equal(githubMergeState("UNKNOWN", "DIRTY"), "conflicting");
});

test("only GitHub threads neither resolved nor outdated are kept, with their first comment", () => {
  assert.deepEqual(githubThreads(fixture("github-review-threads.json")), [
    { id: "PRRT_fixture1", path: "src/export.ts", body: "Pourquoi ne pas réutiliser jsonText ?\n\nIl fait déjà l'échappement.", url: "https://github.com/owner/repo/pull/42#discussion_r1" },
    { id: "PRRT_fixture5", path: "RECIPE.md", body: "Documente le bouton.", url: "https://github.com/owner/repo/pull/42#discussion_r5" },
  ]);
  assert.deepEqual(githubThreads(fixture("github-review-threads-empty.json")), []);
});

test("an Azure DevOps PR is conflicting only when its merge reports conflicts", () => {
  const [pr] = fixture("ado-pr-list-conflicts.json").value;
  assert.equal(adoMergeState(pr.mergeStatus), "conflicting");
  assert.equal(adoMergeState("succeeded"), "clean");
  for (const undecided of ["queued", "notSet", "failure", "rejectedByPolicy", undefined]) assert.equal(adoMergeState(undecided), "unknown");
});

test("Azure DevOps threads still open from a person are kept, linked to the PR page", () => {
  const prUrl = "https://dev.azure.com/org/project/_git/repo/pullrequest/42";
  assert.deepEqual(adoThreads(fixture("ado-threads.json"), prUrl), [
    { id: "1002", path: "src/export.ts", body: "Le séparateur doit suivre la locale.\nVoir la note.", url: prUrl },
    { id: "1004", path: null, body: "Ajoute un test pour le cas vide.", url: prUrl },
    { id: "1099", path: "src/pending.ts", body: "En attente de précision.", url: prUrl },
  ]);
  assert.deepEqual(adoThreads({ value: [], count: 0 }, prUrl), []);
});

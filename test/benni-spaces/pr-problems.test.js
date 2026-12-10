import { test } from "node:test";
import assert from "node:assert/strict";
import { problemsOf, toAnnounce, forgetSolved, handOver, unhandedProblems, problemLine, handedLabel, notificationsOf, confierMessage } from "../../mods/benni-spaces/pr-problems.js";

const THREAD_1 = { id: "PRRT_1", path: "src/export.ts", body: "Pourquoi ne pas réutiliser jsonText ?", url: "https://github.com/owner/repo/pull/42#discussion_r1" };
const THREAD_2 = { id: "PRRT_2", path: "RECIPE.md", body: "Documente le bouton.", url: "https://github.com/owner/repo/pull/42#discussion_r2" };
const openPr = (change = {}) => ({
  number: 42, title: "Export CSV", url: "https://github.com/owner/repo/pull/42", headRefName: "feat/export-csv", headRefOid: "abc",
  state: "OPEN", isDraft: false, checks: [], baseRefName: "main", mergeState: "clean", threads: [], ...change,
});
const kinds = (problems) => problems.map((p) => p.kind);
const PR_KEY = JSON.stringify(["", "/Users/me/Code/repo", "feat/export-csv"]);
const OTHER_PR_KEY = JSON.stringify(["wsl", "/home/me/repo", "fix/parser"]);
const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

// The reads of one PR in a row, as the poller makes them: the keys announced at each read.
function announcedAlong(reads, notified = {}) {
  const announced = [];
  reads.forEach((pr, i) => {
    const result = toAnnounce(PR_KEY, pr, notified, NOW + i * 30000);
    announced.push(result.fresh.map((p) => p.key));
    notified = result.notified;
  });
  return { announced, notified };
}

test("a conflicting PR has a conflict; one GitHub has not decided yet has none", () => {
  assert.deepEqual(kinds(problemsOf(openPr({ mergeState: "conflicting" }))), ["conflict"]);
  assert.deepEqual(kinds(problemsOf(openPr({ mergeState: "unknown" }))), []);
  assert.deepEqual(kinds(problemsOf(openPr())), []);
});

test("each unresolved thread is a problem of its own; threads that could not be read are none", () => {
  const problems = problemsOf(openPr({ mergeState: "conflicting", threads: [THREAD_1, THREAD_2] }));
  assert.deepEqual(kinds(problems), ["conflict", "thread", "thread"]);
  assert.deepEqual(problems.slice(1).map((p) => p.thread), [THREAD_1, THREAD_2]);
  assert.deepEqual(kinds(problemsOf(openPr({ threads: null }))), []);
});

test("a merged or closed PR has no problem left", () => {
  for (const state of ["MERGED", "CLOSED"]) {
    assert.deepEqual(problemsOf(openPr({ state, mergeState: "conflicting", threads: [THREAD_1] })), []);
  }
  assert.deepEqual(problemsOf(null), []);
});

test("a conflict is announced once while it lasts, and again when it comes back after a clean merge", () => {
  const conflicting = openPr({ mergeState: "conflicting" });
  const { announced } = announcedAlong([conflicting, conflicting, openPr(), conflicting]);
  assert.deepEqual(announced, [["conflict"], [], [], ["conflict"]]);
});

test("a conflict seen through an undecided merge right after a push is announced once", () => {
  const conflicting = openPr({ mergeState: "conflicting" });
  const { announced } = announcedAlong([conflicting, openPr({ mergeState: "unknown" }), conflicting]);
  assert.deepEqual(announced, [["conflict"], [], []]);
});

test("a thread is announced once, even resolved and reopened, and a new thread is announced", () => {
  const { announced } = announcedAlong([
    openPr({ threads: [THREAD_1] }),
    openPr({ threads: [] }),
    openPr({ threads: [THREAD_1] }),
    openPr({ threads: null }),
    openPr({ threads: [THREAD_1, THREAD_2] }),
  ]);
  assert.deepEqual(announced, [["thread|PRRT_1"], [], [], [], ["thread|PRRT_2"]]);
});

test("a problem present at the first read after a restart is announced once, then never again", () => {
  const pr = openPr({ mergeState: "conflicting", threads: [THREAD_1] });
  const first = announcedAlong([pr]);
  assert.deepEqual(first.announced, [["conflict", "thread|PRRT_1"]]);

  const saved = JSON.parse(JSON.stringify(first.notified));
  const afterRestart = announcedAlong([pr, pr], saved);
  assert.deepEqual(afterRestart.announced, [[], []]);
});

test("a merged or closed PR forgets its announced problems; other PRs keep theirs", () => {
  const notified = { [`${PR_KEY}|conflict`]: NOW, [`${PR_KEY}|thread|PRRT_1`]: NOW, [`${OTHER_PR_KEY}|thread|X`]: NOW };
  for (const state of ["MERGED", "CLOSED"]) {
    const after = toAnnounce(PR_KEY, openPr({ state }), notified, NOW + 1000);
    assert.deepEqual(after.fresh, []);
    assert.deepEqual(Object.keys(after.notified), [`${OTHER_PR_KEY}|thread|X`]);
  }
});

test("an announced problem not seen for 30 days is forgotten, one still seen is kept", () => {
  const notified = { [`${OTHER_PR_KEY}|conflict`]: NOW - 31 * DAY, [`${PR_KEY}|thread|PRRT_1`]: NOW - 31 * DAY };
  const after = toAnnounce(PR_KEY, openPr({ threads: [THREAD_1] }), notified, NOW);
  assert.deepEqual(after.fresh, []);
  assert.deepEqual(after.notified, { [`${PR_KEY}|thread|PRRT_1`]: NOW });
});

test("problems handed to the agent stay handed until a new thread or a conflict that came back", () => {
  const conflicting = openPr({ mergeState: "conflicting", threads: [THREAD_1] });
  let handed = handOver(PR_KEY, conflicting, {}, NOW);
  const read = (pr) => { handed = forgetSolved(PR_KEY, pr, handed); return unhandedProblems(PR_KEY, pr, handed).map((p) => p.key); };

  assert.deepEqual(read(conflicting), []);
  assert.deepEqual(read(openPr({ mergeState: "unknown", threads: null })), []);
  assert.deepEqual(read(conflicting), []);
  assert.deepEqual(read(openPr({ mergeState: "conflicting", threads: [THREAD_1, THREAD_2] })), ["thread|PRRT_2"]);
  assert.deepEqual(read(openPr({ threads: [THREAD_1] })), []);
  assert.deepEqual(read(conflicting), ["conflict"]);
});

const THREAD_3 = { id: "PRRT_3", path: "src/export.ts", body: "Le séparateur doit suivre la locale.", url: "https://github.com/owner/repo/pull/42#discussion_r3" };

test("the card's problem line names the conflict's base and counts the comments", () => {
  const all = openPr({ mergeState: "conflicting", threads: [THREAD_1, THREAD_2, THREAD_3] });
  assert.deepEqual(problemLine(all, problemsOf(all)), { conflict: "conflit avec main", comments: "3 commentaires", tone: "ansi1" });

  const oneComment = openPr({ threads: [THREAD_1] });
  assert.deepEqual(problemLine(oneComment, problemsOf(oneComment)), { conflict: null, comments: "1 commentaire", tone: "ansi3" });

  const conflictOnly = openPr({ mergeState: "conflicting", baseRefName: "develop" });
  assert.deepEqual(problemLine(conflictOnly, problemsOf(conflictOnly)), { conflict: "conflit avec develop", comments: null, tone: "ansi1" });

  assert.equal(problemLine(openPr(), []), null);
});

test("once handed, the card says what went to the agent", () => {
  const all = openPr({ mergeState: "conflicting", threads: [THREAD_1, THREAD_2, THREAD_3] });
  assert.equal(handedLabel(problemsOf(all)), "Envoyé à l'agent · conflit, 3 commentaires");
  assert.equal(handedLabel(problemsOf(openPr({ threads: [THREAD_1] }))), "Envoyé à l'agent · 1 commentaire");
  assert.equal(handedLabel(problemsOf(openPr({ mergeState: "conflicting" }))), "Envoyé à l'agent · conflit");
});

test("a new conflict and new comments each give one warning toast", () => {
  const pr = openPr({ mergeState: "conflicting", threads: [THREAD_1, THREAD_2] });
  assert.deepEqual(notificationsOf(pr, problemsOf(pr)), [
    { title: "Conflit sur #42", body: "feat/export-csv ne fusionne plus avec main", level: "warning" },
    { title: "2 commentaires sur #42", body: "src/export.ts · « Pourquoi ne pas réutiliser jsonText ? »", level: "warning" },
  ]);
  const general = { id: "1004", path: null, body: "\n  Ajoute un test pour le cas vide.\nDétails plus bas.", url: pr.url };
  assert.deepEqual(notificationsOf(pr, problemsOf(openPr({ threads: [general] }))), [
    { title: "1 commentaire sur #42", body: "« Ajoute un test pour le cas vide. »", level: "warning" },
  ]);
  assert.deepEqual(notificationsOf(pr, []), []);
});

test("the message names the PR, its base and each thread with path, quote and link, in French", () => {
  const pr = openPr({ mergeState: "conflicting", threads: [THREAD_1, THREAD_3, THREAD_2] });
  assert.equal(confierMessage(pr, problemsOf(pr), null), [
    "La PR #42 (feat/export-csv) a des problèmes à corriger :",
    "",
    "1. Conflit de fusion avec main. Mets la branche à jour depuis main, résous les conflits, lance les tests, commite et pousse.",
    "",
    "2. Commentaires de revue non traités (3) :",
    "- src/export.ts : « Pourquoi ne pas réutiliser jsonText ? » https://github.com/owner/repo/pull/42#discussion_r1",
    "- src/export.ts : « Le séparateur doit suivre la locale. » https://github.com/owner/repo/pull/42#discussion_r3",
    "- RECIPE.md : « Documente le bouton. » https://github.com/owner/repo/pull/42#discussion_r2",
    "Traite chaque commentaire, réponds sur le fil si tu ne le suis pas, puis pousse.",
  ].join("\n"));
});

test("a failing CI joins the message with its checks and the end of its logs", () => {
  const pr = openPr({ threads: [THREAD_2] });
  const ci = { failedChecks: [{ name: "build · test", url: "https://github.com/owner/repo/actions/runs/7" }, { name: "lint", url: null }], logs: ["error: boom"] };
  assert.equal(confierMessage(pr, problemsOf(pr), ci), [
    "La PR #42 (feat/export-csv) a des problèmes à corriger :",
    "",
    "1. Commentaires de revue non traités (1) :",
    "- RECIPE.md : « Documente le bouton. » https://github.com/owner/repo/pull/42#discussion_r2",
    "Traite chaque commentaire, réponds sur le fil si tu ne le suis pas, puis pousse.",
    "",
    "2. La CI échoue. Trouve la cause, corrige, commite et pousse.",
    "Checks en échec :",
    "- build · test : https://github.com/owner/repo/actions/runs/7",
    "- lint",
    "Fin des logs des jobs en échec :",
    "```",
    "error: boom",
    "```",
  ].join("\n"));
});

test("a general comment has no path and a long comment is cut to its first line", () => {
  const long = { id: "9", path: null, body: `${"x".repeat(300)}\nsuite`, url: "https://dev.azure.com/org/project/_git/repo/pullrequest/42" };
  const message = confierMessage(openPr({ threads: [long] }), problemsOf(openPr({ threads: [long] })), null);
  const line = message.split("\n").find((l) => l.startsWith("- "));
  assert.equal(line, `- Sur la PR : « ${"x".repeat(159)}… » https://dev.azure.com/org/project/_git/repo/pullrequest/42`);
  assert.doesNotMatch(message, /[\u2013\u2014]/);
});

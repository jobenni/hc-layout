import { test } from "node:test";
import assert from "node:assert/strict";
import { statusButtons, taskOperations, cleanCard, codeTint, withoutAgentSince, resumableNow, orphansText, resumeAllLabel } from "../../mods/benni-cockpit/task-actions.js";

const task = (status, fields = {}) => ({ id: 9, status, sessionId: "s-9", folder: "/w/x", ...fields });
const labels = (buttons) => buttons.map((button) => [button.action, button.label, button.tint]);

test("ideas and tasks to do offer Lancer; done tasks offer nothing", () => {
  assert.deepEqual(labels(statusButtons(task("idea"), { live: false })), [["launch", "Lancer", "accent"]]);
  assert.deepEqual(labels(statusButtons(task("todo"), { live: false })), [["launch", "Lancer", "accent"]]);
  assert.deepEqual(statusButtons(task("closed"), { live: false }), []);
});

test("a running task with its agent offers Pause, which asks a confirmation while the agent works", () => {
  const [calm] = statusButtons(task("running"), { live: true, agentWorking: false });
  assert.deepEqual([calm.action, calm.label, calm.tint, calm.confirm], ["pause", "Pause", "muted", false]);
  const [working] = statusButtons(task("running"), { live: true, agentWorking: true });
  assert.equal(working.confirm, true);
  assert.equal(working.tooltip, "L'agent travaille : la pause coupe son tour en cours. Le worktree et les fichiers restent.");
});

test("a paused task, or a running one without agent, offers Reprendre and Nettoyer; Relancer when no session is known", () => {
  assert.deepEqual(labels(statusButtons(task("paused"), { live: false })), [["resume", "Reprendre", "accent"], ["clean", "Nettoyer", "ansi5"]]);
  assert.deepEqual(labels(statusButtons(task("running"), { live: false })), [["resume", "Reprendre", "accent"], ["clean", "Nettoyer", "ansi5"]]);
  const [relaunch] = statusButtons(task("paused", { sessionId: null }), { live: false });
  assert.deepEqual([relaunch.label, relaunch.tooltip], ["Relancer", "Session inconnue : une nouvelle conversation démarre sur la branche"]);
});

const entry = (id, kind, machine, taskId, state, fields = {}) => ({ id, kind, machine, taskId, state, steps: [], error: "", startedAt: 0, ...fields });

test("each task shows its latest operation: a busy label while it runs, a French line when it failed", () => {
  const launches = {
    a: entry("a", "pause", "", 9, "failed", { error: "son agent ne répond pas.", startedAt: 1 }),
    b: entry("b", "resume", "", 9, "running", { startedAt: 2 }),
    c: entry("c", "pause", "wsl", 9, "running", { startedAt: 1 }),
    d: entry("d", "launch", "", 4, "failed", { error: "le projet « x » n'est pas déclaré.", startedAt: 1 }),
    e: entry("rall:|7", "resume", "", 7, "failed", { error: "la tâche n'a pas de dossier.", startedAt: 1 }),
    f: entry("f", "resume", "", 8, "failed", { error: "Le worktree a disparu : /w/x.", startedAt: 1 }),
    g: entry("g", "launch", "", 3, "running", { startedAt: 1 }),
    h: entry("h", "resume", "", 2, "done", { startedAt: 1 }),
    all: entry("all", "resume-all", "", null, "running", { startedAt: 1 }),
  };
  const operations = taskOperations(launches);
  assert.deepEqual(operations["|9"], { busy: "Reprise…", error: null, worktreeGone: null });
  assert.deepEqual(operations["wsl|9"], { busy: "Pause…", error: null, worktreeGone: null });
  assert.deepEqual(operations["|4"], { busy: null, error: "Lancement impossible : le projet « x » n'est pas déclaré.", worktreeGone: null });
  assert.deepEqual(operations["|7"], { busy: null, error: "Reprise impossible : la tâche n'a pas de dossier.", worktreeGone: null });
  assert.deepEqual(operations["|8"], { busy: null, error: "Le worktree a disparu : /w/x.", worktreeGone: "/w/x" });
  assert.deepEqual(operations["|3"], { busy: "Lancement…", error: null, worktreeGone: null });
  assert.equal(operations["|2"], undefined);
  assert.equal(Object.keys(operations).some((key) => key.includes("null")), false);
});

test("the Nettoyer operations stay out of the row: their card shows them", () => {
  const launches = { a: entry("a", "clean-check", "", 5, "running"), b: entry("b", "clean", "", 6, "failed", { error: "x" }) };
  assert.deepEqual(taskOperations(launches), {});
});

const files = (n) => Array.from({ length: n }, (_, i) => ({ code: i === 0 ? "??" : "M", path: `src/f${i}.ts` }));

test("the Nettoyer card checks first, then asks to remove a clean worktree, keeping the branch", () => {
  assert.deepEqual(cleanCard({ check: null, clean: null }), { phase: "checking", text: "Vérification du worktree…" });
  assert.deepEqual(cleanCard({ check: entry("c", "clean-check", "", 11, "running"), clean: null }), { phase: "checking", text: "Vérification du worktree…" });
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "remove", worktree: "/w/hc/feat-bench", branch: "feat/bench", files: [], fileCount: 0 } });
  assert.deepEqual(cleanCard({ check, clean: null }), { phase: "clean", worktree: "/w/hc/feat-bench", keeps: "La branche feat/bench et ses commits restent." });
});

test("uncommitted files make the red card: six lines at most, then how many more", () => {
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "dirty", worktree: "/w/x", branch: "b", files: files(9), fileCount: 9 } });
  const card = cleanCard({ check, clean: null });
  assert.equal(card.phase, "dirty");
  assert.equal(card.title, "9 fichiers non commités");
  assert.equal(card.files.length, 6);
  assert.equal(card.more, "+ 3 autres");
  assert.equal(card.worktree, "/w/x");
  const one = cleanCard({ check: { ...check, result: { ...check.result, files: files(1), fileCount: 1 } }, clean: null });
  assert.deepEqual([one.title, one.more], ["1 fichier non commité", null]);
});

test("more files than the worker lists still count in the title and the rest line", () => {
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "dirty", worktree: "/w/x", branch: "b", files: files(50), fileCount: 80 } });
  const card = cleanCard({ check, clean: null });
  assert.deepEqual([card.title, card.more], ["80 fichiers non commités", "+ 74 autres"]);
});

test("commits on no branch make the red card too, and say how many", () => {
  const result = { outcome: "dirty", worktree: "/w/x", branch: "", files: [], fileCount: 0, strayCommits: 1 };
  const card = cleanCard({ check: entry("c", "clean-check", "", 11, "done", { result }), clean: null });
  assert.equal(card.phase, "dirty");
  assert.equal(card.title, "1 commit hors branche");
  const both = cleanCard({ check: entry("c", "clean-check", "", 11, "done", { result: { ...result, files: files(4), fileCount: 4, strayCommits: 3 } }), clean: null });
  assert.equal(both.title, "4 fichiers non commités · 3 commits hors branche");
});

test("files git ignores, which the removal deletes too, are named on the card before it runs", () => {
  const result = { outcome: "remove", worktree: "/w/x", branch: "b", files: [], fileCount: 0, ignored: [".env", "node_modules/", "dist/", ".cache/", "tmp/"], ignoredCount: 5 };
  const clean = cleanCard({ check: entry("c", "clean-check", "", 11, "done", { result }), clean: null });
  assert.equal(clean.ignored, "Ignorés par git, supprimés aussi : .env, node_modules/, dist/ + 2 autres");
  const dirty = cleanCard({ check: entry("c", "clean-check", "", 11, "done", { result: { ...result, outcome: "dirty", files: files(1), fileCount: 1, ignored: [".env"], ignoredCount: 1 } }), clean: null });
  assert.equal(dirty.ignored, "Ignorés par git, supprimés aussi : .env");
  const none = cleanCard({ check: entry("c", "clean-check", "", 11, "done", { result: { ...result, ignored: [], ignoredCount: 0 } }), clean: null });
  assert.equal(none.ignored ?? null, null);
});

test("a project worked in place has nothing to remove", () => {
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "in-place", worktree: "/r", branch: "main", files: [], fileCount: 0 } });
  assert.deepEqual(cleanCard({ check, clean: null }), { phase: "in-place" });
});

test("while it removes, the card says which step runs; then it closes, or says why it could not", () => {
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "remove", worktree: "/w", branch: "b", files: [], fileCount: 0 } });
  const running = entry("k", "clean", "", 11, "running", { steps: [{ key: "check", state: "done", text: "" }, { key: "close", state: "running", text: "Fermeture du space…" }, { key: "remove", state: "pending", text: "" }] });
  assert.deepEqual(cleanCard({ check, clean: running }), { phase: "running", text: "Fermeture du space…" });
  assert.deepEqual(cleanCard({ check, clean: { ...running, steps: [] } }), { phase: "running", text: "Vérification du worktree…" });
  assert.deepEqual(cleanCard({ check, clean: entry("k", "clean", "", 11, "done", { result: { outcome: "removed" } }) }), { phase: "done" });
  assert.deepEqual(cleanCard({ check, clean: entry("k", "clean", "", 11, "failed", { error: "worktree verrouillé" }) }), { phase: "error", error: "Nettoyage impossible : worktree verrouillé" });
  assert.deepEqual(cleanCard({ check: entry("c", "clean-check", "", 11, "failed", { error: "le dossier /w n'existe plus." }), clean: null }), { phase: "error", error: "Nettoyage impossible : le dossier /w n'existe plus." });
});

test("files that appeared between the check and Nettoyer bring the red card back", () => {
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "remove", worktree: "/w", branch: "b", files: [], fileCount: 0 } });
  const clean = entry("k", "clean", "", 11, "done", { result: { outcome: "dirty", worktree: "/w", branch: "b", files: files(2), fileCount: 2 } });
  assert.equal(cleanCard({ check, clean }).phase, "dirty");
});

test("each porcelain code takes its colour: modified, added, deleted, untracked", () => {
  assert.deepEqual(["M", "A", "D", "??", "R", "MM"].map(codeTint), ["ansi3", "ansi2", "ansi1", "dim", "ansi3", "ansi3"]);
});

test("Tout reprendre counts a running task only once it has had no agent for 30 s, its clock restarting when an agent came back", () => {
  let since = withoutAgentSince({}, ["|9", "wsl|2"], 1000);
  assert.deepEqual(resumableNow(since, 30_999), []);
  since = withoutAgentSince(since, ["|9", "wsl|2", "|4"], 31_000);
  assert.deepEqual(resumableNow(since, 31_000), ["|9", "wsl|2"]);
  since = withoutAgentSince(since, ["|4"], 40_000);
  since = withoutAgentSince(since, ["|9", "|4"], 50_000);
  assert.deepEqual(resumableNow(since, 61_000), ["|4"]);
  assert.deepEqual(resumableNow(since, 80_000).sort(), ["|4", "|9"]);
});

test("a request the worker has not taken yet already shows its busy label", () => {
  const queue = { q1: { id: "q1", kind: "pause", machine: "", taskId: 9, at: 5 }, q2: { id: "q2", kind: "resume-all", at: 5 }, q3: { id: "q3", kind: "clean", machine: "", taskId: 4, at: 5 } };
  const launches = { a: entry("a", "resume", "", 9, "failed", { error: "x", startedAt: 1 }) };
  assert.deepEqual(taskOperations(launches, queue), { "|9": { busy: "Pause…", error: null, worktreeGone: null } });
});

test("after a restart, the notice counts the running tasks left without agent", () => {
  assert.equal(orphansText(3), "3 tâches en cours n'ont plus d'agent.");
  assert.equal(orphansText(1), "1 tâche en cours n'a plus d'agent.");
});

test("Tout reprendre shows its count, then the reprise under way", () => {
  assert.equal(resumeAllLabel(3, null), "Tout reprendre (3)");
  const running = entry("all", "resume-all", "", null, "running", { steps: [{ key: "resume-all", state: "running", text: "Reprise 2/3…", error: "" }] });
  assert.equal(resumeAllLabel(3, running), "Reprise 2/3…");
  assert.equal(resumeAllLabel(3, { ...running, steps: [{ key: "resume-all", state: "pending", text: "", error: "" }] }), "Reprise…");
  assert.equal(resumeAllLabel(3, { ...running, state: "done" }), "Tout reprendre (3)");
});

test("a done task offers Nettoyer only while its worktree is still on disk", () => {
  assert.deepEqual(statusButtons(task("closed"), { live: false, leftover: false }), []);
  const [clean] = statusButtons(task("closed"), { live: false, leftover: true });
  assert.deepEqual([clean.action, clean.label, clean.tint, clean.tooltip], ["clean", "Nettoyer", "ansi5", "Son worktree est encore sur le disque"]);
});

test("a vanished worktree makes the card say there is nothing to remove", () => {
  const check = entry("c", "clean-check", "", 11, "done", { result: { outcome: "gone", worktree: "/w/x", branch: "b", files: [], fileCount: 0 } });
  assert.deepEqual(cleanCard({ check, clean: null }), { phase: "gone", worktree: "/w/x" });
});

test("a clean card offers to delete the branch, warning when commits would be lost", () => {
  const result = { outcome: "remove", worktree: "/w/eve/test", branch: "test", files: [], fileCount: 0 };
  const card = (fields) => cleanCard({ check: entry("c", "clean-check", "", 11, "done", { result: { ...result, ...fields } }), clean: null });
  assert.equal(card({ deletableBranch: false, branchOnlyCommits: 0 }).deleteBranch, undefined);
  assert.deepEqual(card({ deletableBranch: true, branchOnlyCommits: 0 }).deleteBranch, { branch: "test", risky: false, warning: null });
  assert.deepEqual(card({ deletableBranch: true, branchOnlyCommits: 1 }).deleteBranch,
    { branch: "test", risky: true, warning: "1 commit n'est que sur test : supprimer la branche le perdrait." });
  assert.equal(card({ deletableBranch: true, branchOnlyCommits: 3 }).deleteBranch.warning, "3 commits ne sont que sur test : supprimer la branche les perdrait.");
});

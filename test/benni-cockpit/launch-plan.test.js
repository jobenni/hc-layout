import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { worktreeFolder, tabName, newSessionArgv, resumeArgv, CLAUDE_VIA_LOGIN_SHELL, primingMessage, randomUuid, claudeChoice } from "../../mods/benni-cockpit/launch-plan.js";

test("a branch feat/x gives the folder <dir>/<repo>/feat-x", () => {
  assert.equal(worktreeFolder("/Users/johan/.herdr/worktrees", "hc-layout", "feat/x"), "/Users/johan/.herdr/worktrees/hc-layout/feat-x");
  assert.equal(worktreeFolder("/w/", "api", "a/b/c"), "/w/api/a-b-c");
});

test("the tab is « <id> · <titre> »", () => {
  assert.equal(tabName(19, "Ajouter l'export CSV"), "19 · Ajouter l'export CSV");
});

// The arguments the wrapper hands to claude: what comes after `sh -c <wrapper> sh`.
const claudeArgs = (argv) => {
  assert.deepEqual(argv.slice(0, 4), ["sh", "-c", CLAUDE_VIA_LOGIN_SHELL, "sh"]);
  return argv.slice(4);
};

test("a new launch passes --session-id <uuid> and -n <tab>; a resume passes --resume <id> only", () => {
  assert.deepEqual(claudeArgs(newSessionArgv("6f1c…", "19 · Export")), ["--session-id", "6f1c…", "-n", "19 · Export"]);
  assert.deepEqual(claudeArgs(resumeArgv("6f1c…")), ["--resume", "6f1c…"]);
});

test("a chosen model and effort follow as --model and --effort, on a new launch and on a resume", () => {
  const choice = { model: "opus", effort: "high" };
  assert.deepEqual(claudeArgs(newSessionArgv("6f1c…", "19 · Export", choice)), ["--session-id", "6f1c…", "-n", "19 · Export", "--model", "opus", "--effort", "high"]);
  assert.deepEqual(claudeArgs(resumeArgv("6f1c…", choice)), ["--resume", "6f1c…", "--model", "opus", "--effort", "high"]);
  assert.deepEqual(claudeArgs(newSessionArgv("6f1c…", "19 · Export", { model: "haiku" })), ["--session-id", "6f1c…", "-n", "19 · Export", "--model", "haiku"]);
});

test("only a known model and effort reach claude: anything else is left to claude's default", () => {
  assert.deepEqual(claudeChoice({ model: "fable", effort: "xhigh" }), { model: "fable", effort: "xhigh" });
  assert.deepEqual(claudeChoice({ model: "--dangerously-skip-permissions", effort: "huge" }), { model: "", effort: "" });
  assert.deepEqual(claudeChoice(undefined), { model: "", effort: "" });
  assert.deepEqual(claudeArgs(resumeArgv("6f1c…", { model: "-p" })), ["--resume", "6f1c…"]);
});

test("claude starts through the person's own shell, so their claude function or alias applies", () => {
  assert.match(CLAUDE_VIA_LOGIN_SHELL, /fish\) exec "\$SHELL" -c 'claude \$argv' -- "\$@"/);
  assert.match(CLAUDE_VIA_LOGIN_SHELL, /exec claude "\$@"$/);
});

test("the login shell wrapper is the one benni-routines uses, line for line", () => {
  const body = (path) => /CLAUDE_VIA_LOGIN_SHELL = \[\n([\s\S]*?)\]\.join/.exec(readFileSync(new URL(path, import.meta.url), "utf8"))[1];
  assert.equal(body("../../mods/benni-cockpit/launch-plan.js"), body("../../mods/benni-routines/runs.js"));
});

test("the priming message holds the project context, then the brief, then the issue; never the contract", () => {
  const message = primingMessage({ projectName: "hc-layout", context: "  Mods Herdr en JS.\nTests : node --test.\n", brief: "Ajouter l'export CSV\nDans le menu …", issueUrl: "https://github.com/x/y/issues/4" });
  assert.equal(message, "Contexte du projet hc-layout :\nMods Herdr en JS.\nTests : node --test.\n\nTâche :\nAjouter l'export CSV\nDans le menu …\n\nIssue : https://github.com/x/y/issues/4");
  assert.doesNotMatch(message, /Cockpit benni|benni\/cockpit|titles\//);
});

test("without context the message is the brief alone; an issue already in the brief is not repeated", () => {
  assert.equal(primingMessage({ context: "  \n", brief: "Traite l'issue https://x/4" , issueUrl: "https://x/4" }), "Tâche :\nTraite l'issue https://x/4");
  assert.equal(primingMessage({ brief: "Lire le mergeStatus ADO" }), "Tâche :\nLire le mergeStatus ADO");
});

test("the message never starts with a dash, so claude can't take it for an option", () => {
  assert.doesNotMatch(primingMessage({ context: "- liste", brief: "--help" }), /^-/);
  assert.doesNotMatch(primingMessage({ brief: "- point" }), /^-/);
});

test("session ids are random version 4 uuids, as claude --session-id wants", () => {
  const ids = new Set(Array.from({ length: 50 }, () => randomUuid()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("a skill opens the priming message, so Claude runs it on the rest", () => {
  assert.equal(primingMessage({ brief: "Corriger le crash", skill: "/grill-with-docs" }), "/grill-with-docs Tâche :\nCorriger le crash");
  assert.equal(primingMessage({ projectName: "hc", context: "Mods.", brief: "X", skill: "/fix" }).startsWith("/fix Contexte du projet hc :\n"), true);
});

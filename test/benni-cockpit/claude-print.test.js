import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { claudePrintCommand, printedResult } from "../../mods/benni-cockpit/claude-print.js";

// A real `claude -p --output-format json` answer (2026-12-10), ids and text replaced.
const SUCCESS = readFileSync(new URL("./fixtures/claude-print-success.json", import.meta.url), "utf8");
const withEnvelope = (fields) => JSON.stringify({ ...JSON.parse(SUCCESS), ...fields });

test("claude -p runs without HC_TERMINAL_ID, so the Cockpit hook stays silent, with only the tools named and the prompt after --", () => {
  const [program, args] = claudePrintCommand({ prompt: "Bonjour", allowedTools: ["ToolSearch", "mcp__x__read"] });
  assert.equal(program, "env");
  assert.deepEqual(args.slice(0, 2), ["-u", "HC_TERMINAL_ID"]);
  const claudeAt = args.indexOf("claude");
  assert.deepEqual(args.slice(claudeAt, claudeAt + 4), ["claude", "-p", "--output-format", "json"]);
  const allowedAt = args.indexOf("--allowedTools");
  assert.deepEqual(args.slice(allowedAt + 1, allowedAt + 3), ["ToolSearch", "mcp__x__read"]);
  assert.ok(args.includes("--disallowedTools"));
  for (const tool of ["Bash", "Write", "Edit"]) assert.ok(args.slice(args.indexOf("--disallowedTools")).includes(tool), tool);
  assert.deepEqual(args.slice(-2), ["--", "Bonjour"]);
});

test("a Claude config dir is passed as CLAUDE_CONFIG_DIR; without one, none is set", () => {
  const [, withDir] = claudePrintCommand({ prompt: "x", configDir: "/Users/someone/.claude-work" });
  assert.ok(withDir.indexOf("CLAUDE_CONFIG_DIR=/Users/someone/.claude-work") < withDir.indexOf("claude"));
  const [, withoutDir] = claudePrintCommand({ prompt: "x" });
  assert.ok(!withoutDir.some((arg) => arg.startsWith("CLAUDE_CONFIG_DIR=")));
});

test("no tool allowed leaves --allowedTools out", () => {
  const [, args] = claudePrintCommand({ prompt: "x" });
  assert.ok(!args.includes("--allowedTools"));
});

test("a file given as input goes to claude's stdin through sh, never into its arguments", () => {
  const [program, args] = claudePrintCommand({ prompt: "Rédige", stdinFile: "/tmp/chain/transcript.txt" });
  assert.equal(program, "sh");
  assert.deepEqual(args.slice(0, 3), ["-c", 'exec "$@" < "$0"', "/tmp/chain/transcript.txt"]);
  assert.equal(args[3], "env");
  assert.deepEqual(args.slice(-2), ["--", "Rédige"]);
});

test("the text of a successful answer is its result", () => {
  assert.equal(printedResult({ code: 0, stdout: SUCCESS, stderr: "" }), "Réponse anonymisée.");
});

test("an answer marked is_error is refused with its first line", () => {
  const stdout = withEnvelope({ is_error: true, subtype: "error_during_execution", result: "Credit balance is too low\nmore" });
  assert.throws(() => printedResult({ code: 1, stdout, stderr: "" }), { message: "claude -p a échoué : Credit balance is too low" });
});

test("no JSON on stdout gives stderr's first line, or the exit code", () => {
  const stderr = "Error: Input must be provided either through stdin or as a prompt argument when using --print\n";
  assert.throws(() => printedResult({ code: 1, stdout: "", stderr }), {
    message: "claude -p a échoué : Error: Input must be provided either through stdin or as a prompt argument when using --print",
  });
  assert.throws(() => printedResult({ code: 127, stdout: "", stderr: "" }), { message: "claude -p a échoué (code 127)" });
});

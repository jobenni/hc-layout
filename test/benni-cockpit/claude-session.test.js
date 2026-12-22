import { test } from "node:test";
import assert from "node:assert/strict";
import { writeSessionRunArgs, writeSessionVerdict, writeSessionForgetCommand, TRUST_NEEDED, WRITE_SESSION_TIMEOUT_MS } from "../../mods/benni-cockpit/claude-session.js";

const FOLDER = "/Users/someone/.config/herdr-app/cockpit-recordings/c1";
const SESSION = "0b6f3c2e-8d4a-4f1e-9c7b-2a5d6e8f1a3c";
const run = (extra = {}) => writeSessionRunArgs({ prompt: "Écris", folder: FOLDER, id: "c1", sessionId: SESSION, tools: ["ToolSearch", "mcp__claude-artifacts__db_write"], ...extra });
const afterDash = (args) => args.slice(args.indexOf("--") + 1);

test("the write runs an interactive claude, never claude -p, in a background hc terminal of the chain's folder", () => {
  const args = run();
  assert.deepEqual(args.slice(0, 2), ["run", "--bg"]);
  assert.ok(args.includes("--no-parent") && args.includes("--no-notify"));
  assert.equal(args[args.indexOf("--cwd") + 1], FOLDER);
  assert.equal(args[args.indexOf("--label") + 1], "cockpit.write=c1");
  const command = afterDash(args);
  assert.deepEqual(command.slice(0, 7), ["env", "-u", "HC_TERMINAL_ID", "fish", "-c", "cc-synovo $argv", "--"]);
  assert.ok(!command.includes("-p") && !command.includes("--print"));
  assert.equal(command[command.indexOf("--session-id") + 1], SESSION);
  assert.equal(command.at(-1), "Écris");
});

test("only the tools named run without a question, plus reading the fiche and writing the result file: no command", () => {
  const command = afterDash(run());
  assert.equal(command[command.indexOf("--permission-mode") + 1], "default", "dontAsk refuses db_write, whose question Claude Code always asks");
  const allowed = command.slice(command.indexOf("--allowedTools") + 1, command.indexOf("--disallowedTools"));
  assert.deepEqual(allowed, [
    "ToolSearch", "mcp__claude-artifacts__db_write",
    `Read(/${FOLDER}/draft.md)`, `Edit(/${FOLDER}/write-result.json)`,
  ]);
  const denied = command.slice(command.indexOf("--disallowedTools") + 1, command.lastIndexOf("--"));
  for (const tool of ["Bash", "NotebookEdit", "WebFetch", "WebSearch"]) assert.ok(denied.includes(tool), tool);
  assert.ok(!denied.includes("Write") && !denied.includes("Edit"), "a bare Write or Edit would take the result file away");
});

test("the write's conversation is erased from cc-synovo's config once it ended: its transcript and what it left beside", () => {
  const [program, args] = writeSessionForgetCommand("/Users/someone", SESSION);
  assert.equal(program, "sh");
  assert.deepEqual(args.slice(-2), ["/Users/someone/.claude-synovo", SESSION]);
  const script = args[1];
  for (const place of ['projects/*/"$2".jsonl', '"$d/$2"', 'rmdir "$d/memory" "$d"', 'file-history/"$2"', 'session-env/"$2"', 'todos/"$2"-*']) assert.ok(script.includes(place), place);
  assert.match(script, /^cd "\$1" \|\| exit 0;/);
});

test("only a session id may be erased: anything else could name another file", () => {
  for (const bad of ["", "*", "../x", "0b6f3c2e-8d4a-4f1e-9c7b-2a5d6e8f1a3c/..", null]) {
    assert.throws(() => writeSessionForgetCommand("/Users/someone", bad), /session/);
  }
});

const T0 = Date.parse("2026-12-11T10:00:00Z");
const look = (fields) => ({ outcome: { live: true, exitCode: null, reason: null, status: "working", turn: 1 }, resultText: null, screen: "", startedAt: T0, now: T0 + 30000, ...fields });

test("the result file ends the write, whatever the terminal says", () => {
  const text = '{"ok": true, "cree": false, "notesExistantes": true}\n';
  assert.deepEqual(writeSessionVerdict(look({ resultText: text })), { kind: "result", text });
  assert.deepEqual(writeSessionVerdict(look({ resultText: text, outcome: { live: false, exitCode: 0, status: null, turn: 1 } })), { kind: "result", text });
});

test("a session still at work, or starting, is waited for", () => {
  assert.deepEqual(writeSessionVerdict(look({})), { kind: "pending" });
  assert.deepEqual(writeSessionVerdict(look({ outcome: { live: true, status: "idle", turn: 0 } })), { kind: "pending" });
  assert.deepEqual(writeSessionVerdict(look({ outcome: null })), { kind: "pending" });
});

test("the trust dialog of a folder never approved stops the write with what Johan must do once", () => {
  const screen = " Accessing workspace:\n\n /Users/someone/.config/herdr-app/cockpit-recordings/c1\n\n Quick safety check: Is this a project you created or one you trust?\n ❯ No, exit\n   Yes, I trust this folder";
  const verdict = writeSessionVerdict(look({ outcome: { live: true, status: "blocked", turn: 0 }, screen }));
  assert.deepEqual(verdict, { kind: "failed", reason: TRUST_NEEDED });
  assert.match(TRUST_NEEDED, /cockpit-recordings/);
  assert.doesNotMatch(TRUST_NEEDED, /[—–]/);
});

const KEY = "cockpit-write-c1-0";
const DB_WRITE_ASKED = "approve Claude Artifacts - Edit this artifact’s data (MCP)";
const DB_WRITE_SCREEN = ` Tool use\n Claude Artifacts — Edit this artifact’s data Tool: (MCP)\n slug: "d916ef31"\n idempotencyKey: "${KEY}"\n ops:\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;
const blocked = (permissionAsked) => ({ live: true, status: "blocked", turn: 1, permissionAsked });

test("db_write's question for the chain's own key waits for Johan's answer", () => {
  assert.deepEqual(writeSessionVerdict(look({ outcome: blocked(DB_WRITE_ASKED), screen: DB_WRITE_SCREEN, key: KEY })), { kind: "awaiting" });
});

test("a db_write the chain did not ask for is never shown as the fiche's: the write fails", () => {
  const failed = { kind: "failed", reason: "Claude attendait une réponse : l'écriture n'a pas abouti" };
  assert.deepEqual(writeSessionVerdict(look({ outcome: blocked(DB_WRITE_ASKED), screen: DB_WRITE_SCREEN, key: "cockpit-write-c2-0" })), failed);
  assert.deepEqual(writeSessionVerdict(look({ outcome: blocked(DB_WRITE_ASKED), screen: "Do you want to proceed?", key: KEY })), failed);
});

test("any other question from Claude stops the write", () => {
  assert.deepEqual(writeSessionVerdict(look({ outcome: blocked("approve Microsoft 365 - Send mail (MCP)"), screen: DB_WRITE_SCREEN, key: KEY })),
    { kind: "failed", reason: "Claude attendait une réponse : l'écriture n'a pas abouti" });
  assert.deepEqual(writeSessionVerdict(look({ outcome: blocked(null), screen: "Allow db_write?", key: KEY })),
    { kind: "failed", reason: "Claude attendait une réponse : l'écriture n'a pas abouti" });
});

test("a turn ended, an error or a session gone without a result file fails, since nothing says it wrote", () => {
  assert.deepEqual(writeSessionVerdict(look({ outcome: { live: true, status: "done", turn: 1 } })), { kind: "failed", reason: "Claude a fini sans donner de résultat" });
  assert.deepEqual(writeSessionVerdict(look({ outcome: { live: true, status: "error", turn: 1 } })), { kind: "failed", reason: "Claude s'est arrêté sur une erreur" });
  assert.deepEqual(writeSessionVerdict(look({ outcome: { live: false, exitCode: 1, status: null, turn: 1 } })), { kind: "failed", reason: "la session Claude s'est fermée (code 1)" });
});

test("a session that runs too long fails, and says so when Johan did not approve the write", () => {
  const late = T0 + WRITE_SESSION_TIMEOUT_MS + 1;
  assert.deepEqual(writeSessionVerdict(look({ now: late })), { kind: "failed", reason: "Claude n'a pas répondu à temps" });
  assert.deepEqual(writeSessionVerdict(look({ now: late, outcome: blocked(DB_WRITE_ASKED), screen: DB_WRITE_SCREEN, key: KEY })),
    { kind: "failed", reason: "l'écriture n'a pas été confirmée à temps" });
});

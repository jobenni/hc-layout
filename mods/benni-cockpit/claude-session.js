// How the recording chain writes a validated fiche into the artefact: an interactive cc-synovo (never
// `claude -p`, which does not load the claude-artifacts server) in a background hc terminal of the
// chain's folder. The session reads the fiche from draft.md and ends by writing its answer into
// write-result.json, the only file it may write; the worker watches for that file and the
// session's status. Claude Code asks a person before every db_write, whatever the permission
// rules say: the worker shows Johan that question and he answers it. Its conversation is erased
// once the write ended. Plain values in and out.

import { CHAIN_FILES } from "./recording-files.js";
import { RECORDING_CLAUDE, RECORDING_CLAUDE_CONFIG_DIR } from "./claude-print.js";

export const WRITE_SESSION_TIMEOUT_MS = 600000;

export const TRUST_NEEDED = "Claude demande d'approuver le dossier des enregistrements. Une seule fois : dans un terminal, lance « cc-synovo » dans ~/.config/herdr-app/cockpit-recordings, choisis « Yes, I trust this folder », quitte, puis Réessayer.";

const NEVER_ALLOWED = ["Bash", "NotebookEdit", "WebFetch", "WebSearch"];

/** A permission rule's absolute path: `//` then the path without its leading slash. */
const absoluteRulePath = (path) => `/${path}`;

/**
 * hc's arguments for the write session of chain `id`: `tools` may run, the fiche (draft.md) may be
 * read and the result (write-result.json) written. The default permission mode, never dontAsk
 * (which turns db_write's question into a refusal) nor cc-synovo's own auto: any other call asks,
 * and a question other than db_write's fails the write (writeSessionVerdict). Without
 * HC_TERMINAL_ID the Cockpit hook stays silent. `sessionId` names its conversation, so
 * writeSessionForgetCommand can erase it.
 */
export function writeSessionRunArgs({ prompt, folder, id, sessionId, tools }) {
  return [
    "run", "--bg", "--json", "--no-parent", "--no-notify", "--label", `cockpit.write=${id}`, "--cwd", folder, "--",
    "env", "-u", "HC_TERMINAL_ID",
    ...RECORDING_CLAUDE, "--session-id", sessionId, "--permission-mode", "default",
    "--allowedTools", ...tools,
    `Read(${absoluteRulePath(`${folder}/${CHAIN_FILES.draft}`)})`,
    `Edit(${absoluteRulePath(`${folder}/${CHAIN_FILES.writeResult}`)})`,
    "--disallowedTools", ...NEVER_ALLOWED,
    "--", prompt,
  ];
}

const TRUST_DIALOG = /trust this folder/i;

/** How Claude Code's status names the db_write question: « approve Claude Artifacts - Edit this artifact's data (MCP) ». */
const DB_WRITE_QUESTION = /Claude Artifacts\b.*Edit this artifact.s data/i;

/**
 * Whether the session asks Johan to approve the write it was told to make: db_write's question,
 * with the chain's idempotency key `key` on screen, so a db_write it was not told to make is
 * never shown as the fiche's.
 */
const asksForTheWrite = (outcome, screen, key) => DB_WRITE_QUESTION.test(outcome.permissionAsked ?? "")
  && Boolean(key) && String(screen ?? "").includes(`idempotencyKey: "${key}"`);

const goneReason = (exitCode) => exitCode === null || exitCode === undefined
  ? "la session Claude a disparu"
  : `la session Claude s'est fermée (code ${exitCode})`;

/**
 * What one look at the write session says: { kind: "result", text } once write-result.json holds
 * something, { kind: "awaiting" } while it waits for Johan to approve db_write with the chain's
 * key `key`, { kind: "pending" } while it works or starts, else { kind: "failed", reason }. A
 * session that stops without that file failed: nothing says it wrote. `outcome` is capture.js
 * terminalOutcomeOf's (null when hc could not tell), `screen` the terminal's text.
 */
export function writeSessionVerdict({ outcome, resultText, screen, key, startedAt, now }) {
  if (String(resultText ?? "").trim()) return { kind: "result", text: resultText };
  const awaiting = Boolean(outcome?.live) && outcome.status === "blocked" && asksForTheWrite(outcome, screen, key);
  if (now - startedAt > WRITE_SESSION_TIMEOUT_MS) {
    return { kind: "failed", reason: awaiting ? "l'écriture n'a pas été confirmée à temps" : "Claude n'a pas répondu à temps" };
  }
  if (awaiting) return { kind: "awaiting" };
  if (!outcome) return { kind: "pending" };
  if (!outcome.live) return { kind: "failed", reason: goneReason(outcome.exitCode) };
  if (outcome.status === "blocked") {
    return { kind: "failed", reason: TRUST_DIALOG.test(screen ?? "") ? TRUST_NEEDED : "Claude attendait une réponse : l'écriture n'a pas abouti" };
  }
  if (outcome.status === "error") return { kind: "failed", reason: "Claude s'est arrêté sur une erreur" };
  if (outcome.status === "done" && outcome.turn > 0) return { kind: "failed", reason: "Claude a fini sans donner de résultat" };
  return { kind: "pending" };
}

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * [program, args] for exec that erase the write session `sessionId` from cc-synovo's config: its
 * transcript (which holds the fiche and the meeting's notes), what Claude keeps beside it, and its
 * project folder once empty but for the empty memory folder Claude makes (each chain folder gets
 * its own). An id
 * that is not a session id is refused, so the globs never name another file.
 */
export function writeSessionForgetCommand(home, sessionId) {
  if (!SESSION_ID.test(String(sessionId ?? ""))) throw new Error(`id de session invalide : ${sessionId}`);
  return ["sh", [
    "-c", 'cd "$1" || exit 0; for f in projects/*/"$2".jsonl; do [ -e "$f" ] || continue; d=${f%/*}; rm -rf "$f" "$d/$2"; rmdir "$d/memory" "$d" 2>/dev/null; done; rm -rf file-history/"$2" session-env/"$2" todos/"$2"-*; exit 0',
    "sh", `${home}/${RECORDING_CLAUDE_CONFIG_DIR}`, sessionId,
  ]];
}

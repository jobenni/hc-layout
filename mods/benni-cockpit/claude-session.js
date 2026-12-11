// How the recording chain writes a validated fiche into the artefact: an interactive `claude` (never
// `claude -p`, which does not load the claude-artifacts server) in a background hc terminal of the
// chain's folder. The session reads the fiche from draft.md and ends by writing its answer into
// write-result.json, the only file it may write; the worker watches for that file and the
// session's status. Plain values in and out.

import { CHAIN_FILES } from "./recording-files.js";

export const WRITE_SESSION_TIMEOUT_MS = 600000;

export const TRUST_NEEDED = "Claude demande d'approuver le dossier des enregistrements. Une seule fois : dans un terminal, lance « claude » dans ~/.config/herdr-app/cockpit-recordings, choisis « Yes, I trust this folder », quitte, puis Réessayer.";

const NEVER_ALLOWED = ["Bash", "NotebookEdit", "WebFetch", "WebSearch"];

/** A permission rule's absolute path: `//` then the path without its leading slash. */
const absoluteRulePath = (path) => `/${path}`;

/**
 * hc's arguments for the write session of chain `id`: `tools` may run, the fiche (draft.md) may be
 * read and the result (write-result.json) written, nothing else; dontAsk denies every other call
 * instead of asking a person nobody watches. Without HC_TERMINAL_ID the Cockpit hook stays silent.
 */
export function writeSessionRunArgs({ prompt, folder, id, tools, configDir = null }) {
  return [
    "run", "--bg", "--json", "--no-parent", "--no-notify", "--label", `cockpit.write=${id}`, "--cwd", folder, "--",
    "env", "-u", "HC_TERMINAL_ID",
    ...(configDir ? [`CLAUDE_CONFIG_DIR=${configDir}`] : []),
    "claude", "--permission-mode", "dontAsk",
    "--allowedTools", ...tools,
    `Read(${absoluteRulePath(`${folder}/${CHAIN_FILES.draft}`)})`,
    `Edit(${absoluteRulePath(`${folder}/${CHAIN_FILES.writeResult}`)})`,
    "--disallowedTools", ...NEVER_ALLOWED,
    "--", prompt,
  ];
}

const TRUST_DIALOG = /trust this folder/i;

const goneReason = (exitCode) => exitCode === null || exitCode === undefined
  ? "la session Claude a disparu"
  : `la session Claude s'est fermée (code ${exitCode})`;

/**
 * What one look at the write session says: { kind: "result", text } once write-result.json holds
 * something, { kind: "pending" } while it works or starts, else { kind: "failed", reason }. A
 * session that stops without that file failed: nothing says it wrote. `outcome` is capture.js
 * terminalOutcomeOf's (null when hc could not tell), `screen` the terminal's text.
 */
export function writeSessionVerdict({ outcome, resultText, screen, startedAt, now }) {
  if (String(resultText ?? "").trim()) return { kind: "result", text: resultText };
  if (now - startedAt > WRITE_SESSION_TIMEOUT_MS) return { kind: "failed", reason: "Claude n'a pas répondu à temps" };
  if (!outcome) return { kind: "pending" };
  if (!outcome.live) return { kind: "failed", reason: goneReason(outcome.exitCode) };
  if (outcome.status === "blocked") {
    return { kind: "failed", reason: TRUST_DIALOG.test(screen ?? "") ? TRUST_NEEDED : "Claude attendait une réponse : l'écriture n'a pas abouti" };
  }
  if (outcome.status === "error") return { kind: "failed", reason: "Claude s'est arrêté sur une erreur" };
  if (outcome.status === "done" && outcome.turn > 0) return { kind: "failed", reason: "Claude a fini sans donner de résultat" };
  return { kind: "pending" };
}

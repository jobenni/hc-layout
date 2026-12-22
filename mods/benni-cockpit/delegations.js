// The delegation queue of one machine's benni/delegations.json, written by the worker alone: an
// agent's `deleg create` leaves a request file, the worker admits it here, starts at most
// DELEGATION_LIMIT at once over every machine, and records how each ended. Plain values in and out.
//
// File: { version: 1, delegations: [{ id, from: { session, terminal }, machine, repo, branch,
//         upstream: { remote, branch }, folder, prefix, command, status, exitCode, output, error,
//         terminal, notified, createdAt, startedAt, finishedAt }] }.
// status: queued, running, done, failed, cancelled, or refused (a chain: never queued).

export const DELEGATION_LIMIT = 2;
export const OUTPUT_LINES = 200;
export const OUTPUT_BYTES = 65536;
const KEEP_DAYS = 7;
// readTextFile reads 1 MiB at most: past this size the oldest outputs are emptied.
const FILE_BYTES_MAX = 800 * 1024;
const DAY_MS = 24 * 3600 * 1000;

const isEnded = (status) => status !== "queued" && status !== "running";
const iso = (now) => new Date(now).toISOString();

const delegationsIn = (file) => (Array.isArray(file?.delegations) ? file.delegations : []);

/** A delegations.json as read (parsed), or throws when it holds no « delegations » list: never written over. */
export function delegationsFileOf(file) {
  if (!Array.isArray(file?.delegations)) throw new Error("delegations.json ne contient pas de liste « delegations ».");
  return { version: 1, ...file, delegations: file.delegations };
}

function withDelegation(file, id, update) {
  const delegations = delegationsIn(file);
  const index = delegations.findIndex((delegation) => delegation.id === id);
  if (index < 0) throw new Error(`Délégation ${id} inconnue.`);
  const next = [...delegations];
  next[index] = update(delegations[index]);
  return { ...file, version: 1, delegations: next };
}

// A delegation id names files and a terminal label.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const isSafeId = (id) => typeof id === "string" && SAFE_ID.test(id);

const isText = (value) => typeof value === "string" && value.trim() !== "";

function requestProblem(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) return "Demande illisible : ce n'est pas un objet.";
  if (!isText(request.command)) return "Demande sans commande.";
  if (!isText(request.machine)) return "Demande sans machine cible.";
  if (!isText(request.from?.terminal)) return "Demande sans terminal demandeur.";
  return null;
}

/**
 * { request, problem } from deleg/requests/<id>.json: the request under the id of its file name,
 * and the French reason it can't run (null when it can). A request with a problem is still
 * admitted, as refused, so `deleg status` can tell why.
 */
export function requestOfFile(id, text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { request: { id, problem: "Demande illisible : ce n'est pas du JSON." }, problem: "Demande illisible : ce n'est pas du JSON." };
  }
  const problem = requestProblem(parsed);
  return { request: { ...(problem ? {} : parsed), id, ...(problem ? { problem } : {}) }, problem };
}

export const CHAIN_REFUSED = "Une délégation ne peut pas en demander une autre.";

/**
 * The bare terminal ids, on `machine` (null: this computer), of the terminals running delegations
 * run in: what `deleg` writes as a request's `from.terminal` (its HC_TERMINAL_ID) there.
 */
export function terminalsRunningDelegationsOn(delegations, machine) {
  const addresses = delegations.filter((delegation) => delegation.status === "running" && delegation.terminal).map((delegation) => delegation.terminal);
  return new Set(addresses
    .filter((address) => (machine ? address.startsWith(`${machine}/`) : !address.includes("/")))
    .map((address) => (machine ? address.slice(machine.length + 1) : address)));
}

/**
 * { file, refused }: the file with `request` queued (once per id), or kept as refused with its
 * French reason when it is sent from one of `delegationTerminals` (terminalsRunningDelegationsOn
 * of the requesting machine). `deleg` itself refuses to run inside a delegation.
 */
export function admit(file, request, now, { delegationTerminals = new Set() } = {}) {
  const delegations = delegationsIn(file);
  if (delegations.some((delegation) => delegation.id === request.id)) return { file, refused: null };
  const refused = request.problem
    ?? (delegationTerminals.has(request.from?.terminal) ? CHAIN_REFUSED : null);
  const { problem, ...fields } = request;
  const delegation = {
    ...fields, status: refused ? "refused" : "queued", exitCode: null, output: "", error: refused ?? "", terminal: null, notified: false,
    createdAt: request.createdAt ?? iso(now), startedAt: null, finishedAt: refused ? iso(now) : null,
  };
  return { file: { version: 1, delegations: [...delegations, delegation] }, refused };
}

/**
 * The queued delegations to start now, oldest first: as many as DELEGATION_LIMIT leaves beside the
 * running ones of `delegations` (every machine's), skipping those whose target is not ready.
 */
export function startable(delegations, { isReady, limit = DELEGATION_LIMIT }) {
  const running = delegations.filter((delegation) => delegation.status === "running").length;
  return delegations
    .filter((delegation) => delegation.status === "queued" && isReady(delegation.machine))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, Math.max(0, limit - running));
}

/** The delegation running; throws when it is no longer queued. */
export function start(file, id, now) {
  return withDelegation(file, id, (delegation) => {
    if (delegation.status !== "queued") throw new Error(`La délégation ${id} n'est plus en file.`);
    return { ...delegation, status: "running", startedAt: iso(now) };
  });
}

const utf8Length = (codePoint) => (codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4);

/**
 * The end of a command's output worth keeping: blank lines at its end dropped, then its last
 * `lines` lines, then its last `bytes` bytes of UTF-8, cut between two characters.
 */
export function truncateOutput(text, { lines = OUTPUT_LINES, bytes = OUTPUT_BYTES } = {}) {
  const raw = String(text ?? "");
  const endsWithNewline = /\n\s*$/.test(raw);
  const kept = raw.replace(/\s+$/, "").split("\n").slice(-lines);
  const tail = kept.join("\n") + (endsWithNewline && kept.join("") !== "" ? "\n" : "");
  const chars = Array.from(tail);
  let size = 0;
  let from = chars.length;
  while (from > 0) {
    const next = size + utf8Length(chars[from - 1].codePointAt(0));
    if (next > bytes) break;
    size = next;
    from -= 1;
  }
  return chars.slice(from).join("");
}

/** Ended: done when the command exited 0, else failed with its code or `error`. */
export function finish(file, id, { exitCode = null, output = "", error = "" }, now) {
  return withDelegation(file, id, (delegation) => {
    if (isEnded(delegation.status)) return delegation;
    const done = exitCode === 0 && !error;
    return { ...delegation, status: done ? "done" : "failed", exitCode, output: truncateOutput(output), error, terminal: null, finishedAt: iso(now) };
  });
}

/** Cancelled, from queued or running; an ended one stays as it ended. */
export function cancel(file, id, now, { output = "" } = {}) {
  return withDelegation(file, id, (delegation) => {
    if (isEnded(delegation.status)) return delegation;
    return { ...delegation, status: "cancelled", output: truncateOutput(output), terminal: null, finishedAt: iso(now) };
  });
}

const utf8Size = (text) => Array.from(text).reduce((size, char) => size + utf8Length(char.codePointAt(0)), 0);
const fileSize = (file) => utf8Size(JSON.stringify(file, null, 2)) + 1;

/**
 * The file without the delegations that ended more than `keepDays` ago; then, while it passes
 * FILE_BYTES_MAX, the outputs of the oldest ended ones emptied.
 */
export function prune(file, now, { keepDays = KEEP_DAYS } = {}) {
  const kept = delegationsIn(file).filter((delegation) =>
    !isEnded(delegation.status) || now - Date.parse(delegation.finishedAt ?? delegation.createdAt) < keepDays * DAY_MS);
  let next = { ...file, version: 1, delegations: kept };
  const oldestFirst = kept.filter((delegation) => isEnded(delegation.status) && delegation.output)
    .sort((a, b) => String(a.finishedAt).localeCompare(String(b.finishedAt)));
  for (const delegation of oldestFirst) {
    if (fileSize(next) <= FILE_BYTES_MAX) break;
    next = withDelegation(next, delegation.id, (current) => ({ ...current, output: "" }));
  }
  return next;
}

const COMMAND_SHOWN = 80;

/** The command on one line, cut to COMMAND_SHOWN characters with « … ». */
export function commandLine(command) {
  const line = String(command ?? "").replace(/\s+/g, " ").trim();
  const chars = Array.from(line);
  return chars.length > COMMAND_SHOWN ? `${chars.slice(0, COMMAND_SHOWN - 1).join("").trimEnd()}…` : line;
}

/**
 * The one line typed into the requesting agent once delegation `delegation` ended. `deleg`: how
 * the agent runs the deleg tool, for « Sortie : <deleg> result <id> ».
 */
export function resultMessage(delegation, deleg) {
  const what = `[Cockpit] Délégation ${delegation.id} sur ${delegation.machine} : « ${commandLine(delegation.command)} »`;
  const readIt = `Sortie : ${deleg} result ${delegation.id}`;
  if (delegation.status === "done") return `${what} a réussi (code 0). ${readIt}`;
  if (delegation.status === "cancelled") return `${what} a été annulée.`;
  if (delegation.exitCode !== null && delegation.exitCode !== undefined) return `${what} a échoué (code ${delegation.exitCode}). ${readIt}`;
  return `${what} n'a pas pu tourner : ${delegation.error || "raison inconnue."}`;
}

/** hc's arguments that run delegation `id` on `machine`, in `folder`, with COCKPIT_DELEGATION=<id> in its environment. */
export const delegationRunArgs = ({ id, machine, folder, command }) => [
  "run", "--bg", "--json", "--no-parent", "--no-notify", "--on", machine, "--label", `cockpit.deleg=${id}`,
  "--cwd", folder, "--", "env", `COCKPIT_DELEGATION=${id}`, "sh", "-c", command,
];

/** The terminal's text in `hc read --json`'s answer, "" when the answer is not one. */
export function outputOfRead(stdout) {
  try {
    const text = JSON.parse(String(stdout ?? "").split("\n")[0])?.text;
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

/** The running delegation with the app address of the terminal it runs in; throws once it ended. */
export function attach(file, id, terminal) {
  return withDelegation(file, id, (delegation) => {
    if (delegation.status !== "running") throw new Error(`La délégation ${id} ne tourne plus.`);
    return { ...delegation, terminal };
  });
}

/** { file, marked }: an ended delegation's result marked as sent; marked is false when it already was, or has none yet. */
export function markNotified(file, id) {
  let marked = false;
  const next = withDelegation(file, id, (delegation) => {
    if (!isEnded(delegation.status) || delegation.notified) return delegation;
    marked = true;
    return { ...delegation, notified: true };
  });
  return { file: next, marked };
}

/** The delegation's result marked as not sent: hc refused to type it, so a later look sends it again. */
export function unmarkNotified(file, id) {
  return withDelegation(file, id, (delegation) => ({ ...delegation, notified: false }));
}

/**
 * Where a result goes now, from agents() ({ address, status }): "send" to the requesting agent,
 * "later" while it is blocked on a prompt (hc send refuses a blocked agent), "none" when the
 * terminal is no live agent (a shell, or closed).
 */
export function resultDelivery(agents, address) {
  const agent = (agents ?? []).find((candidate) => candidate.address === address);
  if (!agent) return "none";
  return agent.status === "blocked" ? "later" : "send";
}

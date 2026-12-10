// What still blocks an open PR (a merge conflict, unresolved review threads), when to announce it
// and what « Confier à l'agent » types. Pure: no herdr, tested by node --test.
//
// A PR here is the forge copies' answer: { number, url, headRefName, state, checks, baseRefName,
// mergeState: "conflicting" | "clean" | "unknown", threads: [{ id, path, body, url }] or null when
// they could not be read }.

export function problemsOf(pr) {
  if (pr?.state !== "OPEN") return [];
  const problems = [];
  if (pr.mergeState === "conflicting") problems.push({ key: "conflict", kind: "conflict" });
  for (const thread of pr.threads ?? []) problems.push({ key: `thread|${thread.id}`, kind: "thread", thread });
  return problems;
}

// notified: { "<prKey>|<problem key>": when it was last seen }, kept by the caller (localStorage
// "pr.notified"), so a restart announces what is new and nothing twice. A conflict is forgotten only
// once the merge is known to be clean, so it is announced again if it comes back; a thread id stays
// announced. An undecided merge and threads that could not be read change nothing.
const fullKey = (prKey, problem) => `${prKey}|${problem.key}`;
const FORGOTTEN_AFTER_MS = 30 * 86_400_000;

// Drops what this read proves solved: every key of a merged or closed PR, the conflict of a PR
// whose merge is clean. Also used for what was handed to the agent.
export function forgetSolved(prKey, pr, marked) {
  const kept = { ...marked };
  const finished = pr?.state === "MERGED" || pr?.state === "CLOSED";
  for (const key of Object.keys(kept)) {
    if (!key.startsWith(`${prKey}|`)) continue;
    if (finished || (pr?.state === "OPEN" && pr.mergeState === "clean" && key === `${prKey}|conflict`)) delete kept[key];
  }
  return kept;
}

export function toAnnounce(prKey, pr, notified, now) {
  const kept = forgetSolved(prKey, pr, notified);
  const problems = problemsOf(pr);
  const fresh = problems.filter((problem) => !(fullKey(prKey, problem) in kept));
  for (const [key, seenAt] of Object.entries(kept)) if (now - seenAt > FORGOTTEN_AFTER_MS) delete kept[key];
  for (const problem of problems) kept[fullKey(prKey, problem)] = now;
  return { fresh, notified: kept };
}

// What « Confier à l'agent » sent, kept like the announced keys: { "<prKey>|<problem key>": when }.
export const handOver = (prKey, pr, handed, now) => toAnnounce(prKey, pr, handed, now).notified;

export const unhandedProblems = (prKey, pr, handed) => problemsOf(pr).filter((problem) => !(fullKey(prKey, problem) in handed));

const commentCount = (n) => `${n} commentaire${n > 1 ? "s" : ""}`;
const threadsIn = (problems) => problems.filter((problem) => problem.kind === "thread");
const hasConflict = (problems) => problems.some((problem) => problem.kind === "conflict");

// « conflit avec main · 3 commentaires »: each part null when absent; tone is the theme slot of the worst.
export function problemLine(pr, problems) {
  if (!problems.length) return null;
  const threads = threadsIn(problems).length;
  return {
    conflict: hasConflict(problems) ? `conflit avec ${pr.baseRefName || "la branche de base"}` : null,
    comments: threads ? commentCount(threads) : null,
    tone: hasConflict(problems) ? "ansi1" : "ansi3",
  };
}

export function handedLabel(problems) {
  const threads = threadsIn(problems).length;
  const parts = [hasConflict(problems) ? "conflit" : null, threads ? commentCount(threads) : null].filter(Boolean);
  return `Envoyé à l'agent · ${parts.join(", ")}`;
}

// A review comment's first written line, between guillemets, cut to QUOTE_MAX characters.
const QUOTE_MAX = 160;
function quoteOf(body) {
  const line = (body ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const cut = [...line].length > QUOTE_MAX ? `${[...line].slice(0, QUOTE_MAX - 1).join("").trimEnd()}…` : line;
  return `« ${cut} »`;
}

// The toasts for problems seen for the first time (DF §16): without sound, level warning.
export function notificationsOf(pr, freshProblems) {
  const toasts = [];
  if (hasConflict(freshProblems)) {
    toasts.push({ title: `Conflit sur #${pr.number}`, body: `${pr.headRefName} ne fusionne plus avec ${pr.baseRefName || "sa branche de base"}`, level: "warning" });
  }
  const threads = threadsIn(freshProblems);
  if (threads.length) {
    const { path, body } = threads[0].thread;
    toasts.push({ title: `${commentCount(threads.length)} sur #${pr.number}`, body: [path, quoteOf(body)].filter(Boolean).join(" · "), level: "warning" });
  }
  return toasts;
}

// What « Confier à l'agent » types into the session (DF §14.3). ci: { failedChecks, logs } when
// the CI fails too, else null.
export function confierMessage(pr, problems, ci) {
  const base = pr.baseRefName || "la branche de base";
  const sections = [];
  if (hasConflict(problems)) {
    sections.push(`Conflit de fusion avec ${base}. Mets la branche à jour depuis ${base}, résous les conflits, lance les tests, commite et pousse.`);
  }
  const threads = threadsIn(problems);
  if (threads.length) {
    sections.push([
      `Commentaires de revue non traités (${threads.length}) :`,
      ...threads.map(({ thread }) => `- ${thread.path ?? "Sur la PR"} : ${quoteOf(thread.body)}${thread.url ? ` ${thread.url}` : ""}`),
      "Traite chaque commentaire, réponds sur le fil si tu ne le suis pas, puis pousse.",
    ].join("\n"));
  }
  if (ci) {
    sections.push([
      "La CI échoue. Trouve la cause, corrige, commite et pousse.",
      "Checks en échec :",
      ...ci.failedChecks.map((check) => `- ${check.name}${check.url ? ` : ${check.url}` : ""}`),
      ...(ci.logs.length ? ["Fin des logs des jobs en échec :", "```", ci.logs.join("\n\n"), "```"] : []),
    ].join("\n"));
  }
  return [`La PR #${pr.number} (${pr.headRefName}) a des problèmes à corriger :`, ...sections.map((text, i) => `${i + 1}. ${text}`)].join("\n\n");
}

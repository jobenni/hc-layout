// What is new on a watched pull request, told from what was already seen of it.
//   Seen: { head, checks, conflicting, remarks, oldestRemarkAt }   checks: ids of the failures already told
//   News: { id, at, heldBecause, checks, conflicting, remarks }    what the thread has not been told yet

import { randomUUID } from "node:crypto";
import { BRANCH_RULE } from "../forge/azure-pulls.js";

const REMARKS_KEPT = 20;
const REMARK_MAX = 2000;
const TOLD_CHECKS_KEPT = 300;

const isRemark = (entry) => (entry.kind === "comment" && entry.thread === null)
  || (entry.kind === "review" && (entry.body !== "" || entry.verdict !== "comment"))
  || (entry.kind === "event" && entry.event === "VoteUpdate");

const VERDICTS = { approve: "a approuvé", "request-changes": "demande des changements", "approve-with-suggestions": "a approuvé avec des suggestions", "wait-for-author": "attend l'auteur", dismissed: "avis écarté" };

function remarksOf({ timeline, threads }) {
  const onLines = threads.flatMap(({ path, line, comments }) => comments.map(({ id, author, at, body, url }) => ({ id, author, at, url, path, line, verdict: null, body })));
  const others = timeline.filter(isRemark).map(({ id, author, at, url = null, body = "", verdict, text }) => ({ id, author, at, url, path: null, line: null, verdict: text ?? VERDICTS[verdict] ?? null, body }));
  return [...onLines, ...others].sort((one, other) => one.at.localeCompare(other.at));
}

const failing = ({ outcome, group }) => outcome === "failure" && group !== BRANCH_RULE;

/** seen: null on the first read, when nothing is news. → { seen, checks, conflicting, remarks } */
export function whatChanged(seen, detail, activity) {
  const failed = detail.checkRuns.filter(failing);
  const remarks = remarksOf(activity);
  const oldestRemarkAt = remarks[0]?.at ?? null;
  const isConflicting = detail.mergeable === "unknown" ? seen?.conflicting ?? false : detail.mergeable === "conflicts";
  const answered = new Map(detail.checkRuns.map((check) => [check.id, failing(check)]));
  // A check missing from one answer keeps what was told of it: hosts leave some out when they falter.
  const stillTold = (seen?.checks ?? []).filter((id) => answered.get(id) !== false);
  const next = {
    head: detail.headSha, conflicting: isConflicting, remarks: remarks.map(({ id }) => id), oldestRemarkAt,
    checks: [...new Set([...stillTold, ...failed.map(({ id }) => id)])].slice(-TOLD_CHECKS_KEPT),
  };
  if (!seen) return { seen: next, checks: [], conflicting: false, remarks: [] };
  const [toldChecks, seenRemarks] = [new Set(seen.checks), new Set(seen.remarks)];
  const viewer = activity.viewer ?? (detail.mine ? detail.author?.id : null);
  // Hosts give the last hundred: once one is deleted, an old one comes back into view.
  const comesBack = ({ at }) => activity.truncated && seen.oldestRemarkAt !== null && at < seen.oldestRemarkAt;
  return {
    seen: next,
    checks: failed.filter(({ id }) => !toldChecks.has(id)).map(({ id, name, group, url }) => ({ id, name, group, url })),
    conflicting: isConflicting && !seen.conflicting,
    remarks: remarks.filter((remark) => !seenRemarks.has(remark.id) && !comesBack(remark) && remark.author?.id !== viewer)
      .map(({ author, body, ...remark }) => ({ ...remark, author: author?.login ?? "quelqu'un", body: body.length > REMARK_MAX ? `${body.slice(0, REMARK_MAX)}…` : body })),
  };
}

/** Adds what changed to what still waits to be told, without what is over by now. Null when nothing is left. */
export function gatherNews(waiting, { checks, conflicting, remarks }, detail, at) {
  const outcomes = new Map(detail.checkRuns.map((check) => [check.id, check.outcome]));
  const stillFailing = (waiting?.checks ?? []).filter(({ id }) => outcomes.get(id) === "failure");
  const all = [...waiting?.remarks ?? [], ...remarks];
  const news = {
    id: waiting?.id ?? randomUUID(), at: waiting?.at ?? at, heldBecause: waiting?.heldBecause ?? null,
    checks: [...stillFailing, ...checks],
    conflicting: conflicting || ((waiting?.conflicting ?? false) && detail.mergeable !== "yes"),
    remarks: all.slice(-REMARKS_KEPT), remarksLeftOut: (waiting?.remarksLeftOut ?? 0) + Math.max(0, all.length - REMARKS_KEPT),
  };
  return news.checks.length + news.remarks.length > 0 || news.conflicting ? news : null;
}

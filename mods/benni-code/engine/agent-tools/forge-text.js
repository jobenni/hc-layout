// Pull requests and issues as an agent reads them.

import { clipped } from "./outside-text.js";

const BODY_MAX = 8000;
const COMMENT_MAX = 3000;
const PATCH_MAX = 60000;
const COMMENTS_MAX = 60;

const by = (person) => person?.login ?? "inconnu";
const said = (entries) => entries.filter(({ kind, body }) => ["comment", "review"].includes(kind) && (body || kind === "review")).slice(-COMMENTS_MAX)
  .map(({ kind, author, at, verdict, body }) => `[${by(author)}, ${at}${kind === "review" ? `, relecture : ${verdict}` : ""}]\n${clipped(body, COMMENT_MAX)}`);

export const listedPulls = (rows) => rows.map(({ number, title, state, author, headBranch, baseBranch, checks, review }) => `- nº ${number} : ${title} (${state}, ${headBranch} vers ${baseBranch}, par ${by(author)}, contrôles : ${checks ?? "?"}, relecture : ${review ?? "aucune"})`).join("\n");
export const listedIssues = (rows) => rows.map(({ number, title, stateName, author, labels }) => `- nº ${number} : ${title} (${stateName}, par ${by(author)}${labels.length > 0 ? `, ${labels.map(({ name }) => name).join(", ")}` : ""})`).join("\n");

export function pullText(detail, { timeline, threads }, diff) {
  const { title, url, state, headBranch, baseBranch, author, body, checkRuns, blockedBy } = detail;
  const failing = checkRuns.filter(({ outcome }) => outcome === "failure").map(({ name }) => name);
  const reviews = threads.filter(({ resolved }) => !resolved).map(({ path, line, comments }) => `[fil non résolu, ${path ?? "toute la pull request"}${line ? `:${line}` : ""}]\n${comments.map((comment) => `${by(comment.author)} : ${clipped(comment.body, COMMENT_MAX)}`).join("\n")}`);
  return [
    `${title}\n${url}\nÉtat : ${state}, ${headBranch} vers ${baseBranch}, par ${by(author)}`,
    `Contrôles : ${detail.checks ?? "inconnus"}${failing.length > 0 ? `, en échec : ${failing.join(", ")}` : ""}`,
    blockedBy && `Ce qui bloque : ${blockedBy}`, clipped(body, BODY_MAX), ...said(timeline), ...reviews,
    diff && clipped(diff.files.map(({ path, patch, withheld }) => patch ?? `${path} : ${withheld}`).join("\n"), PATCH_MAX),
  ].filter(Boolean).join("\n\n");
}

export const issueText = ({ title, url, stateName, author, body, timeline }) => [`${title}\n${url}\nÉtat : ${stateName}, par ${by(author)}`, clipped(body, BODY_MAX), ...said(timeline)].filter(Boolean).join("\n\n");

// The projects Johan declares once (benni/projects.json) and what a launch derives from them: the
// repo on a machine, the project of a folder, the title of a brief, the branch of a title.
// Plain values in and out.
//
// File: { version: 1, projects: [{ id, name, repo: { "<machine key>": "<path>" }, subfolder,
//         branchPrefix, baseRef, worktree }] }. Machine keys are this app's: "" for this computer.

import { MAX_TITLE } from "./contract.js";

const machineName = (machineKey) => (machineKey ? machineKey : "cet ordinateur");

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
// The id names benni/context-<id>.md.
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function projectProblem(entry, seenIds) {
  if (!isPlainObject(entry)) return "ce n'est pas un objet.";
  if (!isText(entry.id)) return "« id » manque.";
  if (!SAFE_ID.test(entry.id)) return `l'id « ${entry.id} » ne peut nommer un fichier (lettres, chiffres, . _ -).`;
  if (seenIds.has(entry.id)) return `l'id « ${entry.id} » est déjà pris.`;
  if (!isText(entry.name)) return "« name » manque.";
  if (!isPlainObject(entry.repo)) return "« repo » doit associer chaque machine à un chemin.";
  return null;
}

/**
 * { projects, errors }: the valid projects with their defaults (subfolder "", branchPrefix "",
 * baseRef "origin/HEAD", worktree true), and one French line per project left out. Throws when the
 * JSON is no project list at all.
 */
export function validateProjects(json) {
  if (!isPlainObject(json) || !Array.isArray(json.projects)) throw new Error("projects.json ne contient pas de liste « projects ».");
  const projects = [];
  const errors = [];
  const seenIds = new Set();
  json.projects.forEach((entry, index) => {
    const problem = projectProblem(entry, seenIds);
    if (problem) {
      errors.push(`Projet ${index + 1} : ${problem}`);
      return;
    }
    seenIds.add(entry.id);
    projects.push({ subfolder: "", branchPrefix: "", baseRef: "origin/HEAD", worktree: true, ...entry });
  });
  return { projects, errors };
}

/** { path } of the project's repo on that machine, or { error } saying it has none there. */
export function repoOn(project, machineKey) {
  const path = project.repo?.[machineKey];
  if (typeof path === "string" && path) return { path };
  return { error: `${project.name} n'a pas de dépôt déclaré sur ${machineName(machineKey)}.` };
}

const withoutTrailingSlash = (path) => (path.length > 1 ? path.replace(/\/+$/, "") : path);
/** Where a project works inside a checkout: its root plus its subfolder. */
export const folderIn = (folder, subfolder) => (subfolder ? `${withoutTrailingSlash(folder)}/${subfolder.replace(/^\/+|\/+$/g, "")}` : withoutTrailingSlash(folder));
const holds = (root, folder) => folder === root || folder.startsWith(`${root}/`);

/** The project whose repo plus subfolder on that machine holds `folder`, the longest one; else null. */
export function projectForFolder(projects, machineKey, folder) {
  if (!folder) return null;
  const target = withoutTrailingSlash(folder);
  let best = null;
  let bestLength = -1;
  for (const project of projects) {
    const repo = project.repo?.[machineKey];
    if (!repo) continue;
    const root = folderIn(repo, project.subfolder);
    if (holds(root, target) && root.length > bestLength) {
      best = project;
      bestLength = root.length;
    }
  }
  return best;
}

/** The brief's first non-blank line, trimmed, cut to MAX_TITLE characters with « … ». */
export function titleFromBrief(text) {
  const firstLine = String(text ?? "").split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const characters = [...firstLine.trim()];
  if (characters.length <= MAX_TITLE) return characters.join("");
  return characters.slice(0, MAX_TITLE - 1).join("").trimEnd() + "…";
}

const SLUG_MAX = 40;

/** `prefix` plus the title's slug (no accents, lower case, dashes, SLUG_MAX characters), else plus `fallback`. */
export function branchFromTitle(prefix, title, fallback) {
  const slug = String(title ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, SLUG_MAX).replace(/-+$/, "");
  return `${prefix ?? ""}${slug || fallback}`;
}

/** `name`, else `name-2`, `name-3`… the first one `exists(name)` says is free. */
export function uniqueBranch(name, exists) {
  if (!exists(name)) return name;
  let n = 2;
  while (exists(`${name}-${n}`)) n++;
  return `${name}-${n}`;
}

/** Whether git accepts `name` as a new branch (the rules of git check-ref-format --branch). */
export function isValidBranchName(name) {
  if (typeof name !== "string" || name === "" || name === "@" || name === "HEAD") return false;
  if (name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith(".")) return false;
  if (/[\u0000- \u007f~^:?*[\\]/.test(name) || name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  return name.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"));
}

/**
 * The project an issue's launch uses when no declared project holds its repo: that checkout, on
 * that machine, with every default (id "": the task keeps no project).
 */
export function adHocProject(path, machineKey) {
  const name = withoutTrailingSlash(path).split("/").pop();
  return { id: "", name, repo: { [machineKey]: path }, subfolder: "", branchPrefix: "", baseRef: "origin/HEAD", worktree: true, adHoc: true };
}

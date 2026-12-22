// Réglages › Projets: the projects « + Claude » offers, kept in this computer's benni/projects.json
// (read by benni-cockpit's projects.js, whose rules the checks below repeat: Herdr refuses imports
// between mods). Plain values in and out.
//
// File: { version: 1, projects: [{ id, name, repo: { "<machine key>": "<path>" }, subfolder,
//         branchPrefix, baseRef, worktree }] }, "" the key of this computer. A field left at its
// default is not written; fields this editor does not know are kept.

export const PROJECTS_FILE = "benni/projects.json";
export const DEFAULT_BASE_REF = "origin/HEAD";

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/])/;
const ID_MAX = 40;

/** The file's JSON from its text (null: absent, an empty list); throws a French reason. */
export function parseProjectsFile(text) {
  if (text === null || text.trim() === "") return { version: 1, projects: [] };
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`projects.json illisible : ${error?.message ?? error}`);
  }
  if (!isPlainObject(json) || !Array.isArray(json.projects)) throw new Error("projects.json ne contient pas de liste « projects ».");
  return json;
}

/** The file's entries the section lists: objects with an id, in file order. */
export const listedProjects = (json) => json.projects.filter((entry) => isPlainObject(entry) && typeof entry.id === "string" && entry.id);

/** The id a new project named `name` gets: its slug, free among `takenIds` (`-2`, `-3`…). */
export function idFromName(name, takenIds) {
  const slug = String(name ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, ID_MAX).replace(/-+$/, "") || "projet";
  const taken = new Set(takenIds);
  if (!taken.has(slug)) return slug;
  let n = 2;
  while (taken.has(`${slug}-${n}`)) n++;
  return `${slug}-${n}`;
}

/** The form's values for an entry of the file (null: a new project). */
export function draftOf(entry) {
  return {
    id: entry?.id ?? null,
    name: typeof entry?.name === "string" ? entry.name : "",
    repo: isPlainObject(entry?.repo) ? Object.fromEntries(Object.entries(entry.repo).filter(([, path]) => typeof path === "string")) : {},
    subfolder: typeof entry?.subfolder === "string" ? entry.subfolder : "",
    branchPrefix: typeof entry?.branchPrefix === "string" ? entry.branchPrefix : "",
    baseRef: typeof entry?.baseRef === "string" && entry.baseRef !== DEFAULT_BASE_REF ? entry.baseRef : "",
    worktree: entry?.worktree !== false,
  };
}

const trimmedRepo = (repo) => Object.fromEntries(Object.entries(repo).map(([key, path]) => [key, String(path ?? "").trim()]).filter(([, path]) => path));

/** What keeps the draft from being saved, in French, else null. */
export function draftProblem(draft) {
  if (!String(draft.name ?? "").trim()) return "Donne un nom au projet.";
  const repo = trimmedRepo(draft.repo ?? {});
  if (Object.keys(repo).length === 0) return "Indique le dossier du dépôt sur au moins une machine.";
  const relative = Object.values(repo).find((path) => !ABSOLUTE_PATH.test(path));
  if (relative) return `« ${relative} » n'est pas un chemin absolu.`;
  if (/^\/|\.\./.test(String(draft.subfolder ?? "").trim())) return "Le sous-dossier se donne depuis la racine du dépôt, sans « / » au début ni « .. ».";
  return null;
}

/** The entry the draft writes over `previous` (null: a new one, its id taken from the name). */
function entryOf(draft, previous, takenIds) {
  const entry = { ...(previous ?? {}) };
  entry.id = previous?.id ?? idFromName(draft.name, takenIds);
  entry.name = draft.name.trim();
  entry.repo = trimmedRepo(draft.repo);
  const optional = { subfolder: draft.subfolder.trim().replace(/\/+$/, ""), branchPrefix: draft.branchPrefix.trim(), baseRef: draft.baseRef.trim() };
  for (const [field, value] of Object.entries(optional)) {
    if (value && !(field === "baseRef" && value === DEFAULT_BASE_REF)) entry[field] = value;
    else delete entry[field];
  }
  if (draft.worktree) delete entry.worktree;
  else entry.worktree = false;
  if (!SAFE_ID.test(entry.id)) throw new Error(`l'id « ${entry.id} » ne peut nommer un fichier.`);
  return entry;
}

/** The file with the draft saved: its project replaced in place, or a new one added last. */
export function saveDraft(json, draft) {
  const problem = draftProblem(draft);
  if (problem) throw new Error(problem);
  const projects = [...json.projects];
  const index = draft.id ? projects.findIndex((entry) => isPlainObject(entry) && entry.id === draft.id) : -1;
  if (draft.id && index < 0) throw new Error("Ce projet n'existe plus dans projects.json.");
  const takenIds = listedProjects(json).map((entry) => entry.id);
  const entry = entryOf(draft, index >= 0 ? projects[index] : null, takenIds);
  if (index >= 0) projects[index] = entry;
  else projects.push(entry);
  return { version: 1, ...json, projects };
}

/** The file without project `id`. */
export const removeProject = (json, id) => ({ ...json, projects: json.projects.filter((entry) => !(isPlainObject(entry) && entry.id === id)) });

/** The text written: two-space JSON and a final newline. */
export const projectsText = (json) => `${JSON.stringify(json, null, 2)}\n`;

/** The row's second line: this computer's folder, else « <n> machine(s) ». */
export function repoSummary(entry) {
  const repo = isPlainObject(entry.repo) ? entry.repo : {};
  const here = typeof repo[""] === "string" && repo[""] ? repo[""] : null;
  const elsewhere = Object.keys(repo).filter((key) => key && repo[key]);
  const others = elsewhere.length ? `${elsewhere.join(", ")}` : "";
  if (here) return others ? `${here} · aussi ${others}` : here;
  return others ? `Sur ${others}` : "Aucun dépôt déclaré";
}

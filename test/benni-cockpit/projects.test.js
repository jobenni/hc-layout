import { test } from "node:test";
import assert from "node:assert/strict";
import { validateProjects, repoOn, projectForFolder, titleFromBrief, branchFromTitle, uniqueBranch, isValidBranchName, folderIn } from "../../mods/benni-cockpit/projects.js";

const project = (fields) => ({ id: "hc-layout", name: "hc-layout", repo: { "": "/Users/johan/Code/hc-layout" }, ...fields });

test("a project without a repo on the chosen machine is refused, naming the project and the machine", () => {
  const [hcLayout] = validateProjects({ version: 1, projects: [project()] }).projects;
  assert.deepEqual(repoOn(hcLayout, "wsl"), { error: "hc-layout n'a pas de dépôt déclaré sur wsl." });
  assert.deepEqual(repoOn({ ...hcLayout, repo: { wsl: "/home/johan/hc" } }, ""), { error: "hc-layout n'a pas de dépôt déclaré sur cet ordinateur." });
  assert.deepEqual(repoOn(hcLayout, ""), { path: "/Users/johan/Code/hc-layout" });
});

test("a missing baseRef means origin/HEAD and a missing worktree means true; given values stay", () => {
  const { projects } = validateProjects({ version: 1, projects: [project(), project({ id: "eve", name: "eve", baseRef: "origin/develop", worktree: false })] });
  assert.equal(projects[0].baseRef, "origin/HEAD");
  assert.equal(projects[0].worktree, true);
  assert.equal(projects[1].baseRef, "origin/develop");
  assert.equal(projects[1].worktree, false);
});

test("two projects on one monorepo with different subfolders both validate", () => {
  const repo = { "": "/Users/johan/Code/synovo-api" };
  const { projects, errors } = validateProjects({ version: 1, projects: [
    { id: "api-front", name: "synovo-api · front", repo, subfolder: "front", branchPrefix: "front/" },
    { id: "api-back", name: "synovo-api · back", repo, subfolder: "back" },
  ] });
  assert.deepEqual(errors, []);
  assert.deepEqual(projects.map((p) => [p.id, p.subfolder]), [["api-front", "front"], ["api-back", "back"]]);
});

test("a project without id, name or repo map, or with an id unfit for a file name or taken twice, is left out with its reason", () => {
  const { projects, errors } = validateProjects({ version: 1, projects: [
    project(),
    { name: "sans id", repo: {} },
    { id: "x", repo: { "": "/x" } },
    { id: "y", name: "y", repo: "/y" },
    { id: "../z", name: "z", repo: { "": "/z" } },
    project({ name: "doublon" }),
    "texte",
  ] });
  assert.deepEqual(projects.map((p) => p.name), ["hc-layout"]);
  assert.equal(errors.length, 6);
  assert.match(errors[0], /^Projet 2 : /);
});

test("a file that is no project list is refused as a whole", () => {
  assert.throws(() => validateProjects({ version: 1, projects: {} }), /projects\.json ne contient pas de liste « projects »/);
  assert.throws(() => validateProjects([]), /projects\.json/);
});

test("the focused folder selects the project with the longest repo plus subfolder holding it, on a path boundary", () => {
  const repo = { "": "/c/api", wsl: "/home/j/api" };
  const { projects } = validateProjects({ version: 1, projects: [
    { id: "api", name: "api", repo },
    { id: "api-front", name: "front", repo, subfolder: "front" },
    { id: "apix", name: "apix", repo: { "": "/c/apix" } },
  ] });
  assert.equal(projectForFolder(projects, "", "/c/api/front/src")?.id, "api-front");
  assert.equal(projectForFolder(projects, "", "/c/api/front")?.id, "api-front");
  assert.equal(projectForFolder(projects, "", "/c/api/back")?.id, "api");
  assert.equal(projectForFolder(projects, "", "/c/apix/src")?.id, "apix");
  assert.equal(projectForFolder(projects, "", "/c/frontal"), null);
  assert.equal(projectForFolder(projects, "wsl", "/home/j/api/front/")?.id, "api-front");
  assert.equal(projectForFolder(projects, "wsl", "/c/api/front"), null);
  assert.equal(projectForFolder(projects, "", null), null);
});

test("the title is the start of the brief's first line, 70 characters at most", () => {
  assert.equal(titleFromBrief("Ajouter l'export CSV des tâches\nLe bouton va dans le menu …"), "Ajouter l'export CSV des tâches");
  assert.equal(titleFromBrief("\n   \n  Lire le mergeStatus ADO  \nsuite"), "Lire le mergeStatus ADO");
  const long = "é".repeat(80);
  assert.equal(titleFromBrief(long), `${"é".repeat(69)}…`);
  assert.equal([...titleFromBrief(long)].length, 70);
  assert.equal(titleFromBrief("x".repeat(70)), "x".repeat(70));
  assert.equal(titleFromBrief("  \n "), "");
});

test("the branch is the prefix plus the title's slug: accents stripped, 40 characters of slug at most", () => {
  assert.equal(branchFromTitle("feat/", "Ajouter l'export CSV", "tache-19"), "feat/ajouter-l-export-csv");
  assert.equal(branchFromTitle("", "Réparer   l'été : vite !", "tache-19"), "reparer-l-ete-vite");
  const slug = branchFromTitle("", "Ajouter l'export CSV des tâches du Cockpit en un clic", "tache-19");
  assert.equal(slug, "ajouter-l-export-csv-des-taches-du-cockp");
  assert.equal(slug.length, 40);
  assert.equal(branchFromTitle("feat/", `${"a".repeat(39)} b`, "x"), `feat/${"a".repeat(39)}`, "no dash left at the end of the cut");
  assert.equal(branchFromTitle("feat/", "!!!", "tache-19"), "feat/tache-19");
});

test("a branch that exists gets -2, then -3", () => {
  const existing = new Set(["feat/x", "feat/x-2"]);
  assert.equal(uniqueBranch("feat/y", (name) => existing.has(name)), "feat/y");
  assert.equal(uniqueBranch("feat/x", (name) => existing.has(name)), "feat/x-3");
  assert.equal(uniqueBranch("feat/x-2", (name) => existing.has(name)), "feat/x-2-2");
});

test("branch names git refuses are invalid", () => {
  for (const name of ["feat/export-csv", "fix/ADO_42", "v1.2", "a/b/c"]) assert.equal(isValidBranchName(name), true, name);
  for (const name of ["", " ", "feat x", "-x", "/x", "x/", "x//y", "x..y", "x.lock", "x/.y", ".x", "x.", "@", "x@{y", "x~1", "x^", "x:y", "x?", "x*", "x[", "x\\y", "x\u0007", "HEAD"]) {
    assert.equal(isValidBranchName(name), false, JSON.stringify(name));
  }
});

test("a project works in its checkout's root plus its subfolder", () => {
  assert.equal(folderIn("/w/api/feat-x", "front"), "/w/api/feat-x/front");
  assert.equal(folderIn("/w/api/feat-x/", "/front/"), "/w/api/feat-x/front");
  assert.equal(folderIn("/w/api/feat-x", ""), "/w/api/feat-x");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProjectsFile, idFromName, draftOf, draftProblem, saveDraft, removeProject, repoSummary } from "../../mods/benni-settings/projects-editor.js";
import { validateProjects } from "../../mods/benni-cockpit/projects.js";

const draft = (fields) => ({ ...draftOf(null), name: "HC Layout", repo: { "": "/Users/johan/Code/hc-layout" }, ...fields });

test("an absent file is an empty list, an unreadable one says why", () => {
  assert.deepEqual(parseProjectsFile(null), { version: 1, projects: [] });
  assert.throws(() => parseProjectsFile("{"), /projects\.json illisible/);
  assert.throws(() => parseProjectsFile("{}"), /liste « projects »/);
});

test("a new project takes its id from its name, free among the others", () => {
  assert.equal(idFromName("Génial Projet !", []), "genial-projet");
  assert.equal(idFromName("hc layout", ["hc-layout", "hc-layout-2"]), "hc-layout-3");
  assert.equal(idFromName("!!!", []), "projet");
});

test("a saved project leaves its defaults out and is valid for the Cockpit", () => {
  const json = saveDraft({ version: 1, projects: [] }, draft({ repo: { "": " /a/b ", studio: "" }, baseRef: "origin/HEAD", subfolder: "app/" }));
  assert.deepEqual(json.projects, [{ id: "hc-layout", name: "HC Layout", repo: { "": "/a/b" }, subfolder: "app" }]);
  assert.deepEqual(validateProjects(json).errors, []);
});

test("editing keeps the id, the place in the list and the fields the editor does not know", () => {
  const json = { version: 1, projects: [{ id: "x", name: "X", repo: { "": "/x" }, note: "garde" }, { id: "y", name: "Y", repo: { "": "/y" } }] };
  const saved = saveDraft(json, { ...draftOf(json.projects[0]), name: "X2", worktree: false, branchPrefix: "jb/" });
  assert.deepEqual(saved.projects[0], { id: "x", name: "X2", repo: { "": "/x" }, note: "garde", branchPrefix: "jb/", worktree: false });
  assert.equal(saved.projects[1].id, "y");
});

test("a draft without name, repo or absolute path is refused", () => {
  assert.match(draftProblem(draft({ name: " " })), /nom/);
  assert.match(draftProblem(draft({ repo: { "": "" } })), /au moins une machine/);
  assert.match(draftProblem(draft({ repo: { "": "~/code" } })), /chemin absolu/);
  assert.match(draftProblem(draft({ subfolder: "../x" })), /sous-dossier/);
  assert.equal(draftProblem(draft({ repo: { win: "C:\\code\\x" } })), null);
});

test("a project gone from the file is not recreated by its edit", () => {
  assert.throws(() => saveDraft({ version: 1, projects: [] }, draft({ id: "gone" })), /n'existe plus/);
});

test("removing and summarising", () => {
  const json = { version: 1, projects: [{ id: "x", name: "X", repo: { "": "/x", studio: "/s" } }] };
  assert.deepEqual(removeProject(json, "x").projects, []);
  assert.equal(repoSummary(json.projects[0]), "/x · aussi studio");
  assert.equal(repoSummary({ repo: { studio: "/s" } }), "Sur studio");
});

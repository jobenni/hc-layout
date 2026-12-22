// Projects in the settings: the list, then one project's name, place in the lists, repository and actions.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { pickFolder } from "herdr";
import { badge, button, toggle } from "../ui/controls.js";
import { modelName, plural, tildePath } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { TEXT } from "../ui/tokens.js";
import { EFFORT_LABELS, RUNTIME_MODES } from "./composer-model.js";
import { actionsGroup } from "./settings-actions.js";
import { note, selectMenu, settingRow, settingsGroup, textBox } from "./settings-page.js";
import { execHome } from "../client.js";

const AS_GENERAL = "as-general";

const byName = (a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name, "fr");

export function projectsPanel(page, t) {
  const project = page.engine.shell.projects.find(({ id }) => id === page.project);
  return project ? oneProject(page, project, t) : [list(page, t)];
}

function list(page, t) {
  const { projects, threads } = page.engine.shell;
  const counts = new Map();
  for (const { project } of threads) counts.set(project, (counts.get(project) ?? 0) + 1);
  const add = (cx) => cx.spawn(async (cx) => {
    const folder = await pickFolder({ prompt: "Ajouter" });
    if (folder) page.engine.act(cx, "project.add", { folder }, ({ id }, cx) => page.openProject(id, cx));
  });
  return settingsGroup("projects", "Projets", t, { description: "Chaque dépôt où Claude a travaillé, et ceux que tu ajoutes.", action: button("add-project", "Ajouter un projet", "outline", t, add, { icon: "folder-plus" }),
    rows: [...projects].sort(byName).map((project) => h_flex().id(`project-${project.id}`).w_full().h(50).px(16).gap(12).items_center().cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => page.openProject(project.id, cx))
      .child(icon(project.pinned ? "pin" : "folder", 15, t.muted))
      .child(v_flex().flex_1().min_w(0).child(div().truncate().child(project.name)).child(div().truncate().text_size(TEXT.note).text_color(t.muted).child(tildePath(project.folder, execHome()))))
      .when(project.hidden, (el) => el.child(badge("Masqué", t.muted)))
      .child(div().flex_none().text_size(TEXT.note).text_color(t.faint).child(plural(counts.get(project.id) ?? 0, "thread"))).child(icon("chevron-right", 13, t.faint))) });
}

/** What its new threads start with; « Comme les réglages » leaves the general choice. */
function projectDefaults(page, project, account, t) {
  const { engine } = page;
  const { defaults } = project;
  const general = engine.shell.settings;
  const models = account?.models.length ? account.models : engine.shell.models;
  const asGeneral = (label) => ({ id: AS_GENERAL, label: "Comme les réglages", detail: label });
  const select = (key, options) => selectMenu(page, `project-${key}`, options, defaults[key] ?? AS_GENERAL, t, (picked, cx) => engine.act(cx, "project.change", { id: project.id, defaults: { [key]: picked === AS_GENERAL ? null : picked } }), { width: 230 });
  const efforts = Object.entries(EFFORT_LABELS).map(([id, label]) => ({ id, label }));
  const modes = RUNTIME_MODES.map(({ id, label, detail }) => ({ id, label, detail }));
  const isOwn = Object.values(defaults).some((value) => value !== null);
  const reset = button("project-defaults-reset", "Tout remettre", "ghost", t, (cx) => engine.act(cx, "project.change", { id: project.id, defaults: Object.fromEntries(Object.keys(defaults).map((key) => [key, null])) }), { icon: "rotate-ccw", height: 24, disabled: !isOwn, hint: "Comme les réglages, partout" });
  return settingsGroup("project-defaults", "Nouveaux threads de ce projet", t, { description: "Ce que ce projet demande de différent.", action: reset, rows: [
    settingRow("project-model", "Modèle", null, t, select("model", [asGeneral(modelName(general.defaultModel, models)), ...models.map((model) => ({ id: model.id, label: model.name, detail: model.description }))])),
    settingRow("project-effort", "Effort", null, t, select("effort", [asGeneral(EFFORT_LABELS[general.defaultEffort]), ...efforts])),
    settingRow("project-mode", "Autorisations", null, t, select("runtimeMode", [asGeneral(modes.find(({ id }) => id === general.defaultRuntimeMode)?.label ?? null), ...modes])),
    settingRow("project-interaction", "Façon de travailler", null, t, select("interactionMode", [asGeneral("Travailler"), { id: "build", label: "Travailler" }, { id: "plan", label: "Proposer un plan" }])),
    settingRow("project-place", "Où démarre un thread", null, t, select("newThreadIn", [asGeneral(general.newThreadIn === "worktree" ? "Un worktree neuf" : "Le checkout du projet"), { id: "checkout", label: "Le checkout du projet" }, { id: "worktree", label: "Un worktree neuf" }])),
  ] });
}

/** Shown when the folder holds others than its own. */
function repositoriesGroup(page, project, t) {
  const found = page.repositories?.project === project.id ? page.repositories.list : [];
  if (!found.some(({ folder }) => folder !== project.folder)) return null;
  return settingsGroup("project-repositories", "Dépôts du dossier", t, { description: "Le panneau des modifications passe de l'un à l'autre.", rows: found.map(({ name, folder, branch, repository, hasCommits }, index) => h_flex().id(`repository-${index}`).w_full().min_h(46).px(16).py(6).gap(12).items_center()
    .child(icon("folder-git-2", 15, t.muted))
    .child(v_flex().flex_1().min_w(0).child(div().truncate().child(name)).child(div().truncate().text_size(TEXT.note).text_color(t.muted).child([tildePath(folder, execHome()), branch].filter(Boolean).join(" · "))))
    .when(!hasCommits, (el) => el.child(badge("Sans commit", t.muted)))
    .when(Boolean(repository?.url), (el) => el.child(button(`repository-open-${index}`, "Ouvrir", "outline", t, (cx) => cx.open_url(repository.url), { trailing: "external-link", height: 24 })))) });
}

function oneProject(page, project, t) {
  const { fields, engine } = page;
  const change = (what, then = null) => (cx) => engine.act(cx, "project.change", { id: project.id, ...what }, then);
  const account = engine.shell.accounts.find(({ configDir }) => configDir === project.configDir);
  const { repository } = project;
  const name = fields.projectName.value().trim();
  return [
    settingsGroup("project", project.name, t, { description: tildePath(project.folder, execHome()), rows: [
      settingRow("project-name", "Nom", "Celui des listes. Le dossier ne change pas.", t, h_flex().w(300).flex_none().gap(6).child(div().flex_1().min_w(0).child(textBox(fields.projectName, t))).child(button("save-name", "Enregistrer", "outline", t, change({ name }), { height: 32, disabled: name === "" || name === project.name }))),
      settingRow("project-pinned", "Épingler", "En tête du menu des projets.", t, toggle("project-pinned", project.pinned, t, change({ pinned: !project.pinned }))),
      settingRow("project-hidden", "Montrer dans la barre latérale", "Masqué, ses threads quittent la liste de tous les projets.", t, toggle("project-shown", !project.hidden, t, change({ hidden: !project.hidden }))),
      settingRow("project-account", "Compte Claude", "Pour ses prochains threads. Une conversation commencée garde le sien.", t, selectMenu(page, "project-account", engine.shell.accounts.map((one) => ({ id: one.configDir, label: one.name, detail: tildePath(one.configDir, execHome()) })), project.configDir, t, (configDir, cx) => change({ configDir })(cx), { width: 230 })),
      settingRow("project-agent-tools", "Outils pour les agents", "Claude peut alors lire et lancer d'autres threads, lire et commenter tes pull requests et tes issues, et planifier des tâches, dans les projets qui ont ce choix. Lancer un thread ou écrire sur la forge suit les autorisations du thread : supervisé, il te demande ; en accès complet, non.", t, toggle("project-agent-tools", project.agentTools === true, t, change({ agentTools: !project.agentTools }))),
      settingRow("project-repository", "Dépôt", repository ? `${repository.owner}/${repository.name}` : "Aucun dépôt distant trouvé.", t, repository ? button("open-remote", "Ouvrir", "outline", t, (cx) => cx.open_url(repository.url), { trailing: "external-link", height: 24 }) : null),
    ] }),
    repositoriesGroup(page, project, t),
    projectDefaults(page, project, account, t),
    actionsGroup(page, project, t),
    page.offers.render(project.id, t),
    page.grants.render(project.id, t),
    note("Masquer un projet ou retirer une action n'efface aucun fichier.", t),
  ];
}

// What the palette lists for what is typed. No host call here.

import { nextNeedingMe, projectsByName, projectsByUse, sidebarGroups } from "./sidebar-model.js";

const THREADS_FIRST = 7;
const THREADS_FOUND = 20;
const PROJECTS_FOUND = 8;
const ACTIONS_FIRST = 6;
const SETTINGS_FOUND = 6;

/** `command` is one of client-commands.js or of the conversation; `mode` opens another list of the palette. */
export const ACTIONS = [
  { id: "new", label: "Nouveau thread", icon: "square-pen", keys: "⌘N", command: "new-thread", words: "session conversation claude" },
  { id: "new-in", label: "Nouveau thread dans…", icon: "folder-plus", mode: "projects", words: "projet dossier" },
  { id: "new-free", label: "Nouveau thread sans projet", icon: "message-square-plus", keys: "⌘⌥N", command: "new-thread-free", words: "session dossier provisoire essai" },
  { id: "recent", label: "Revenir au thread vu juste avant", icon: "history", keys: "⌥⇥", command: "recent-thread", words: "visité récent dernier alterner" },
  { id: "next-waiting", label: "Aller au thread qui t'attend", icon: "circle-alert", command: "next-waiting", words: "suivant approbation question" },
  { id: "find", label: "Chercher dans ce thread", icon: "search", keys: "⌘F", command: "find", needsThread: true, words: "recherche messages" },
  { id: "files", label: "Aller à un fichier", icon: "file", keys: "⌘P", mode: "files", words: "ouvrir projet" },
  { id: "content", label: "Chercher dans le projet", icon: "code", keys: "⌘⇧F", mode: "content", words: "recherche contenu fichiers grep" },
  { id: "undo", label: "Annuler la dernière action", icon: "undo-2", command: "undo", words: "retour classé archivé veille" },
  { id: "rename", label: "Renommer ce thread", icon: "pencil", command: "rename", needsThread: true, words: "titre" },
  { id: "regenerate-title", label: "Proposer un autre titre", icon: "wand-sparkles", command: "regenerate-title", needsThread: true, words: "régénérer renommer" },
  { id: "settle", label: "Classer ce thread", icon: "circle-check", keys: "⌘⇧S", command: "settle", needsThread: true, words: "ranger remettre récents" },
  { id: "pin", label: "Épingler ou désépingler ce thread", icon: "pin", keys: "⌘⇧P", command: "pin", needsThread: true },
  { id: "toggle-read", label: "Marquer ce thread comme lu ou non lu", icon: "message-circle", command: "toggle-read", needsThread: true },
  { id: "fork", label: "Dupliquer ce thread", icon: "git-fork", command: "fork", needsThread: true, words: "bifurquer copie" },
  { id: "side-chat", label: "Demander à côté", icon: "message-circle", command: "side-chat", needsThread: true, words: "discussion annexe btw question" },
  { id: "archive", label: "Archiver ce thread", icon: "archive", command: "archive", needsThread: true },
  { id: "copy-reference", label: "Copier la référence du thread", icon: "link", keys: "⌘⇧C", command: "copy-reference", needsThread: true, words: "lien identifiant" },
  { id: "link-pull", label: "Lier une pull request à ce thread…", icon: "git-pull-request", mode: "link-pull", needsThread: true, words: "pr attacher" },
  { id: "link-issue", label: "Lier une issue à ce thread…", icon: "circle-dot", mode: "link-issue", needsThread: true, words: "ticket attacher" },
  { id: "subagents", label: "Montrer les sous-agents", icon: "bot", command: "panel-subagents", needsThread: true, words: "panneau agents" },
  { id: "commit", label: "Commiter", icon: "git-commit-horizontal", command: "commit", needsThread: true, words: "git pousser enregistrer" },
  { id: "pull-request", label: "Créer une pull request", icon: "git-pull-request", command: "pull-request", needsThread: true, words: "git pr" },
  { id: "branch", label: "Changer de branche", icon: "git-branch", keys: "⌘⇧G", command: "branch", words: "git créer" },
  { id: "model", label: "Changer de modèle", icon: "cpu", keys: "⌘⇧M", command: "model", words: "effort opus sonnet haiku" },
  { id: "access", label: "Changer les permissions", icon: "shield", keys: "⌘⇧A", command: "access", words: "accès mode" },
  { id: "previous-worktree", label: "Reprendre le dernier worktree", icon: "folder-git-2", keys: "⌘⌥L", command: "previous-worktree", words: "nouveau thread dossier précédent" },
  { id: "stash", label: "Mettre le message de côté, ou le reprendre", icon: "inbox", keys: "⌘S", command: "stash", words: "brouillon pile" },
  { id: "open-editor", label: "Ouvrir dans l'éditeur", icon: "code", keys: "⌘O", command: "open-editor", needsThread: true, words: "zed vscode cursor" },
  { id: "stop", label: "Arrêter Claude", icon: "circle-stop", command: "stop", needsThread: true, words: "interrompre" },
  { id: "restart-session", label: "Redémarrer la session de Claude", icon: "refresh-cw", command: "restart-session", needsThread: true, words: "relancer mcp" },
  { id: "toggle-details", label: "Afficher ou masquer les détails", icon: "info", keys: "⌘⇧B", command: "toggle-details", needsThread: true, words: "carte contexte" },
  { id: "diff", label: "Voir les modifications", icon: "file-diff", keys: "⌘D", command: "diff", words: "diff changements" },
  { id: "toggle-panel", label: "Afficher ou masquer le panneau", icon: "panel-right", keys: "⌘⌥B", command: "toggle-panel" },
  { id: "toggle-terminals", label: "Afficher ou masquer les terminaux", icon: "panel-bottom", keys: "⌘J", command: "toggle-terminals", words: "shell tiroir" },
  { id: "group-by-project", label: "Ranger les threads par projet", icon: "folder", command: "group-by-project", words: "grouper dossiers barre latérale" },
  { id: "group-by-state", label: "Ranger les threads par état", icon: "list-checks", command: "group-by-state", words: "grouper barre latérale" },
  { id: "next-area", label: "Donner le clavier à la zone suivante", icon: "keyboard", keys: "F6", command: "next-area", words: "focus barre conversation panneau" },
  { id: "themes", label: "Changer de thème…", icon: "wand-sparkles", keys: "⌘⌥A", mode: "themes", words: "couleurs apparence aperçu" },
  { id: "appearance", label: "Clair, sombre ou comme le système", icon: "circle", keys: "⌘⌥⇧A", command: "cycle-appearance", words: "apparence nuit mode" },
  { id: "clone", label: "Cloner un dépôt git…", icon: "download", mode: "clone", words: "ajouter projet adresse url github" },
  { id: "new-project", label: "Créer un projet neuf…", icon: "folder-plus", mode: "new-project", words: "git init dossier" },
  { id: "pull-requests", label: "Pull requests", icon: "git-pull-request", command: "page-pull-requests", words: "page" },
  { id: "issues", label: "Issues", icon: "circle-dot", command: "page-issues", words: "page tickets" },
  { id: "usage", label: "Usage", icon: "gauge", keys: "⌘U", command: "page-usage", words: "page coût jetons limites" },
  { id: "schedule", label: "Tâches planifiées", icon: "calendar-clock", command: "page-schedule", words: "page routines" },
  { id: "settings", label: "Réglages", icon: "settings", command: "page-settings", words: "page préférences options" },
];

const plain = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Every word of `query` is in `text`: 0 when a word of it starts so, 1 when it only holds it, null otherwise. */
export function rankOfMatch(text, query) {
  const target = plain(text);
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.every((word) => target.includes(word))) return null;
  return words.every((word) => new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u").test(target)) ? 0 : 1;
}

function matching(list, query, textOf) {
  if (query === "") return list;
  return list.map((one, index) => ({ one, index, rank: rankOfMatch(textOf(one), query) })).filter(({ rank }) => rank !== null).sort((a, b) => a.rank - b.rank || a.index - b.index).map(({ one }) => one);
}

/** Those that wait for the person, then the newest: what one goes back to. */
function threadsByNeed(shell, now) {
  const [first] = [nextNeedingMe(shell.threads, null, now)].filter(Boolean);
  const attention = sidebarGroups(shell, { now }).find((group) => group.id === "attention")?.threads ?? [];
  const ahead = [...new Set([...(first ? [first] : []), ...attention])];
  return [...ahead, ...shell.threads.filter((thread) => !ahead.includes(thread) && !thread.archivedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))];
}

const CLONE_ADDRESS = /^(?:https?:\/\/|ssh:\/\/|git@|[\w.-]+@[\w.-]+:)\S+$/;
/** The folder a clone makes, from the address typed; null when it is no git address. */
export function cloneName(address) {
  if (!CLONE_ADDRESS.test(address)) return null;
  return address.replace(/\/+$/, "").replace(/\.git$/, "").split(/[/:]/).at(-1) || null;
}

/** A name that can be a folder's. */
export const isFolderName = (name) => name !== "" && !/[/:\\]/.test(name) && !name.startsWith(".");

/** « > » at the start asks for the actions alone. */
export const askedMode = (typed, mode) => (typed.startsWith(">") ? { mode: "actions", query: typed.slice(1).trim() } : { mode, query: typed.trim() });

/**
 * The palette's sections for "all", "actions" and "projects"; each entry is an action, { thread } or { project }.
 * `foundInside`: threads whose conversation holds the query. `project`: the one on screen, whose scripts can be run.
 * `settings`: the rows of the settings, { id, section, title, words }.
 */
export function paletteSections({ shell, mode, query, foundInside = [], shownThread = null, project = null, settings = [], byName = false, now }) {
  const names = new Map(shell.projects.map((project) => [project.id, project.name]));
  const projects = matching(byName ? projectsByName(shell.projects) : projectsByUse(shell.projects), query, (project) => `${project.name} ${project.folder}`);
  if (mode === "projects") return [{ title: "Nouveau thread dans", entries: projects.map((project) => ({ project })) }].filter(({ entries }) => entries.length > 0);
  const offered = ACTIONS.filter((action) => shownThread !== null || !action.needsThread);
  const scripts = (project?.scripts ?? []).map((script) => ({ id: `script-${script.id}`, label: `Lancer : ${script.name}`, icon: "play", words: `action projet script ${script.command}`, script }));
  const actions = matching([...offered, ...(shownThread === null ? [] : scripts)], query, (action) => `${action.label} ${action.words ?? ""}`);
  if (mode === "actions") return [{ title: "Actions", entries: actions }].filter(({ entries }) => entries.length > 0);
  const threads = matching(threadsByNeed(shell, now).filter((thread) => query !== "" || thread.id !== shownThread), query, (thread) => `${thread.title} ${names.get(thread.project) ?? ""} ${thread.branch ?? ""} ${thread.pullRequest ? `#${thread.pullRequest.number}` : ""}`)
    .slice(0, query === "" ? THREADS_FIRST : THREADS_FOUND);
  const inside = query === "" ? [] : foundInside.filter(({ id }) => !threads.some((thread) => thread.id === id));
  return [
    { title: "Threads", entries: threads.map((thread) => ({ thread })) },
    { title: "Actions", entries: query === "" ? actions.slice(0, ACTIONS_FIRST) : actions },
    { title: "Nouveau thread dans", entries: query === "" ? [] : projects.slice(0, PROJECTS_FOUND).map((project) => ({ project })) },
    { title: "Réglages", entries: query === "" ? [] : matching(settings, query, (one) => `${one.title} ${one.words}`).slice(0, SETTINGS_FOUND).map((setting) => ({ setting })) },
    { title: "Dans les conversations", entries: inside.map((thread) => ({ thread })) },
  ].filter(({ entries }) => entries.length > 0);
}

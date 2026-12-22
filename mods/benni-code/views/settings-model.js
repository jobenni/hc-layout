// The settings page's map: its sections, what the search finds, and how Herdr's own files are read. No host call here.

import { PREFERENCES } from "./settings-preferences-model.js";

export const NAVIGATION = [
  { title: null, sections: [
    { id: "general", label: "Général", icon: "sliders-horizontal" },
    { id: "appearance", label: "Apparence", icon: "wand-sparkles" },
    { id: "keys", label: "Raccourcis clavier", icon: "keyboard" },
  ] },
  { title: "Agents", sections: [
    { id: "accounts", label: "Comptes Claude", icon: "bot" },
    { id: "threads", label: "Threads", icon: "messages-square" },
    { id: "chat", label: "Conversation", icon: "message-square" },
    { id: "review", label: "Diffs et pull requests", icon: "git-pull-request" },
    { id: "tools", label: "Serveurs MCP", icon: "plug" },
    { id: "schedule", label: "Tâches planifiées", icon: "calendar-clock", page: "schedule" },
  ] },
  { title: "Espace de travail", sections: [
    { id: "projects", label: "Projets", icon: "folder" },
    { id: "worktrees", label: "Worktrees", icon: "folder-git-2" },
    { id: "terminals", label: "Terminaux", icon: "square-terminal" },
    { id: "forges", label: "Forges", icon: "globe" },
    { id: "machines", label: "Machines", icon: "monitor" },
  ] },
  { title: "Application", sections: [
    { id: "maintenance", label: "Maintenance", icon: "wrench" },
    { id: "update", label: "Mise à jour", icon: "download" },
    { id: "benni", label: "Réglages de Benni", icon: "layers" },
    { id: "about", label: "À propos", icon: "info" },
    { id: "archives", label: "Archives", icon: "archive" },
  ] },
];
export const SECTIONS = NAVIGATION.flatMap(({ sections }) => sections);
export const sectionOf = (id) => SECTIONS.find((section) => section.id === id) ?? null;

/**
 * Every setting shown, by the row that holds it: a row missing here cannot be found by the search.
 * `group`: which of its section's groups holds it, the first when left out.
 */
const ROWS = [
  { id: "confirm-delete", section: "general", title: "Confirmer la suppression", words: "effacer thread demander" },
  { id: "alerts", group: 1, section: "general", title: "Alertes des threads", words: "notification toast prévenir fini attend" },
  { id: "sounds", group: 1, section: "general", title: "Sons d'alerte", words: "bruit audio notification terminal" },
  { id: "appearance", section: "appearance", title: "Clair ou sombre", words: "mode nuit système couleurs dark light" },
  { id: "theme-dark", group: 2, section: "appearance", title: "Thème sombre", words: "couleurs terminal" },
  { id: "theme-light", group: 2, section: "appearance", title: "Thème clair", words: "couleurs terminal" },
  { id: "zoom", section: "appearance", title: "Taille de l'interface", words: "zoom grossir agrandir" },
  { id: "ui-font", group: 1, section: "appearance", title: "Police de l'interface", words: "caractères typographie" },
  { id: "font", group: 1, section: "appearance", title: "Police du code et des terminaux", words: "caractères typographie monospace" },
  { id: "font-size", group: 1, section: "appearance", title: "Taille du texte des terminaux", words: "police caractères" },
  { id: "contrast", group: 1, section: "appearance", title: "Contraste du texte des terminaux", words: "lisible couleurs lecture" },
  { id: "details", group: 3, section: "appearance", title: "Carte de détails", words: "lignes blocs ordre contexte limites session serveurs" },
  { id: "keys", section: "keys", title: "Raccourcis clavier", words: "touches clavier commandes" },
  { id: "accounts", section: "accounts", title: "Comptes Claude", words: "connexion abonnement forfait modèles e-mail dossier configuration" },
  { id: "claude-version", group: 1, section: "accounts", title: "Version de Claude Code", words: "cli programme mise à jour chercher nouvelle" },
  { id: "forges", section: "forges", title: "Comptes de forge", words: "github azure devops gh az connexion dépôts vérifier" },
  { id: "machines", section: "machines", title: "Machines de Herdr", words: "ssh distante serveur ajouter ordinateur" },
  { id: "default-model", section: "threads", title: "Modèle par défaut", words: "opus sonnet haiku fable" },
  { id: "default-effort", section: "threads", title: "Effort par défaut", words: "réflexion" },
  { id: "default-mode", section: "threads", title: "Autorisations par défaut", words: "permission mode accès complet supervisé" },
  { id: "new-thread-in", section: "threads", title: "Où démarre un nouveau thread", words: "checkout worktree dossier" },
  { id: "settle", group: 1, section: "threads", title: "Classer les threads inactifs", words: "ranger jours automatique" },
  { id: "settle-merged", group: 1, section: "threads", title: "Classer quand la pull request est fusionnée", words: "ranger automatique fermée terminée" },
  { id: "resume-at-reset", group: 2, section: "threads", title: "Reprendre quand la limite se remet à zéro", words: "usage limite automatique relancer continuer" },
  { id: "snooze-until-reset", group: 2, section: "threads", title: "Mettre en veille jusqu'à la remise à zéro", words: "usage limite automatique sommeil" },
  { id: "tools-shown", group: 1, section: "chat", title: "Outils montrés dans la conversation", words: "commandes lectures masquer zen journal activité" },
  { id: "compact-idle", group: 3, section: "threads", title: "Compacter les longs threads au repos", words: "contexte mémoire automatique cache" },
  { id: "agent-threads", group: 4, section: "threads", title: "Threads lancés par un agent", words: "outils nombre limite autonome" },
  { id: "agent-depth", group: 4, section: "threads", title: "Agents qui lancent des agents", words: "profondeur étages niveaux" },
  { id: "fallback-model", section: "threads", title: "Modèle de repli", words: "indisponible surcharge secours" },
  { id: "mcp", section: "tools", title: "Serveurs MCP", words: "outils connecter ajouter plugin serveur" },
  { id: "projects", section: "projects", title: "Projets", words: "autorisations mémorisées moment dépôts outils agents nom épingler masquer actions scripts dépôt ajouter compte modèle effort autorisations par défaut" },
  { id: "worktrees-folder", section: "worktrees", title: "Dossier des worktrees", words: "emplacement chemin" },
  { id: "worktrees-report", group: 1, section: "worktrees", title: "Worktrees à nettoyer", words: "supprimer effacer place disque ménage" },
  { id: "engine", section: "maintenance", title: "Moteur", words: "redémarrer relancer état processus node" },
  { id: "keep-awake", group: 1, section: "maintenance", title: "Garder ce Mac éveillé", words: "veille sommeil caffeinate batterie agent" },
  { id: "git-fetch", group: 1, section: "maintenance", title: "Relire les dépôts distants", words: "git fetch fréquence branche retard" },
  { id: "engine-log", section: "maintenance", title: "Journal du moteur", words: "log erreurs trace" },
  { id: "machine", group: 2, section: "maintenance", title: "Charge de ce Mac", words: "processeur mémoire disque cpu" },
  { id: "versions", section: "about", title: "Versions", words: "herdr layout commit numéro" },
  { id: "update-channel", section: "update", title: "Canal de mise à jour", words: "stable canary version branche" },
  { id: "layout-update", section: "update", title: "Mise à jour du layout", words: "installer chercher nouvelle version" },
  { id: "benni-workspaces", section: "benni", title: "Workspaces", words: "groupes spaces machine ancien layout" },
  { id: "benni-wsl", section: "benni", title: "WSL", words: "windows linux distribution ancien layout" },
  { id: "licences", group: 1, section: "about", title: "Licences", words: "open source mit code repris icônes" },
  { id: "archives", section: "archives", title: "Threads archivés", words: "restaurer supprimer" },
];
/** The choices kept by this window have their own table, which says which ones act. */
export const SEARCHABLE = [...ROWS, ...PREFERENCES.filter(({ acts }) => acts).map(({ name, section, group, title, words, needs }) => ({ id: name, section, group, title, words, needs }))];

const plain = (text) => text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/['’]/g, " ");

/** The settings every word of `query` leads to, those named by it first; accents do not count. `hasBlock` leaves out those the layout cannot use. */
export function searchSettings(query, hasBlock = () => true) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const found = SEARCHABLE.filter(({ needs }) => !needs || hasBlock(needs)).flatMap((item) => {
    const title = plain(item.title);
    const all = `${title} ${plain(item.words)} ${plain(sectionOf(item.section).label)}`;
    if (!words.every((word) => all.includes(word))) return [];
    return [{ item, rank: title.startsWith(words[0]) ? 0 : words.every((word) => title.includes(word)) ? 1 : 2 }];
  });
  return found.sort((a, b) => a.rank - b.rank).map(({ item }) => item);
}

/** The archived threads a search keeps, the last archived first. */
export function matchingArchives(threads, projects, query) {
  const names = new Map(projects.map(({ id, name }) => [id, name]));
  const words = plain(query).split(/\s+/).filter(Boolean);
  return threads.map((thread) => ({ thread, project: names.get(thread.project) ?? "Sans projet" }))
    .filter(({ thread, project }) => words.every((word) => plain(`${thread.title} ${project} ${thread.branch ?? ""}`).includes(word)))
    .sort((a, b) => (b.thread.archivedAt ?? "").localeCompare(a.thread.archivedAt ?? ""));
}

/**
 * Herdr's settings.json with `change` in it, everything else as it was; null takes a key out, and Herdr's own
 * default comes back. Throws when the file is not JSON: it is the person's, never to be written over.
 */
export function changedSettings(text, change) {
  let current;
  try {
    current = JSON.parse(text || "{}");
  } catch {
    throw new Error("settings.json n'est pas du JSON valide : corrige-le d'abord.");
  }
  const next = { ...current, ...change };
  for (const [key, value] of Object.entries(change)) if (value === null) delete next[key];
  return `${JSON.stringify(next, null, 2)}\n`;
}

/** settings.json's theme, one name or a pair, as a pair. */
export const themePair = (theme) => (typeof theme === "string" ? { light: theme, dark: theme } : { light: theme?.light ?? null, dark: theme?.dark ?? null });

const KEY_SIGNS = { cmd: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧", enter: "↩", escape: "Échap", tab: "⇥", space: "Espace", backspace: "⌫", delete: "⌦", left: "←", right: "→", up: "↑", down: "↓" };

/** « cmd-shift-p » → « ⌘⇧P », « cmd-- » → « ⌘- ». */
export function keySigns(keys) {
  const parts = keys.endsWith("-") ? [...keys.slice(0, -1).split("-").filter(Boolean), "-"] : keys.split("-");
  return parts.map((part) => KEY_SIGNS[part] ?? part.toUpperCase()).join("");
}

const COMMANDS = {
  "app.quit": "Quitter Herdr", "app.hide": "Masquer Herdr", "app.hide_others": "Masquer les autres applications", "app.palette": "Palette de commandes", "app.settings": "Réglages de Herdr", "app.help": "Aide",
  "app.zoom_in": "Agrandir l'interface", "app.zoom_out": "Réduire l'interface", "app.zoom_reset": "Taille normale", "layout.switch": "Changer de layout", "layout.toggle": "Afficher ou masquer", "mod.open": "Ouvrir",
  "tab.new": "Nouvel onglet", "tab.close": "Fermer l'onglet", "tab.next": "Onglet suivant", "tab.prev": "Onglet précédent", "tab.rename": "Renommer l'onglet", "tab.select": "Aller à l'onglet",
  "space.new": "Nouvel espace", "space.next": "Espace suivant", "space.prev": "Espace précédent", "space.rename": "Renommer l'espace", "space.select": "Aller à l'espace",
  "agent.next": "Agent suivant", "agent.prev": "Agent précédent", "agent.select": "Aller à l'agent",
  "pane.split": "Diviser le terminal", "pane.close": "Fermer le terminal", "pane.zoom": "Agrandir le terminal", "pane.go": "Aller au terminal voisin", "pane.swap": "Échanger avec le terminal voisin",
  "terminal.copy": "Copier", "terminal.paste": "Coller", "terminal.paste_image": "Coller une image", "terminal.search": "Chercher dans le terminal", "terminal.select_all": "Tout sélectionner",
};
const ARGUMENTS = { right: "à droite", left: "à gauche", up: "en haut", down: "en bas", sidebar: "la barre latérale", panel: "le panneau", picker: "le sélecteur" };

/** What a binding does, in words; a command without a name here shows as it is written. */
export function actionLabel(action) {
  if (action === "terminal") return "Laissé au programme du terminal";
  if (action.startsWith("send:")) return "Envoie une séquence au terminal";
  const [name, argument] = action.split(/:(.*)/s);
  return COMMANDS[name] ? [COMMANDS[name], argument === undefined ? null : ARGUMENTS[argument] ?? argument].filter(Boolean).join(" ") : action;
}

const sectionTitle = (section) => ({ global: "Partout", terminal: "Dans un terminal" }[section] ?? (section.startsWith("layout:") ? `Layout ${section.slice(7)}` : section));

/** Herdr's bindings by section, those `query` keeps; two keys for one action share a line. */
export function keyGroups(bindings, query = "") {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const { section, keys, action } of bindings) {
    const label = actionLabel(action);
    if (!words.every((word) => plain(`${label} ${action} ${keys} ${keySigns(keys)}`).includes(word))) continue;
    const rows = groups.get(section) ?? groups.set(section, new Map()).get(section);
    if (rows.has(action)) rows.get(action).keys.push(keys);
    else rows.set(action, { action, label, keys: [keys] });
  }
  return [...groups].map(([section, rows]) => ({ id: section, title: sectionTitle(section), rows: [...rows.values()] }));
}

const BUSY = new Set(["starting", "working", "compacting", "waiting"]);
/** The threads the engine drives right now: stopping it interrupts them. */
export const threadsAtWork = (threads) => threads.filter(({ status }) => BUSY.has(status.kind));

// ── keys.json ─────────────────────────────────────────────────────────────────────────────────────

const MODIFIERS = ["ctrl", "alt", "shift", "cmd"];
/** « Shift-CMD-k » → « shift-cmd-k » in Herdr's order, « ctrl-alt-shift-cmd »; null when it is no key. */
export function chordOf(text) {
  const written = text.trim().toLowerCase();
  const [, before, key] = /^((?:[a-z]+-)*)([a-z]+\d*|[^\s\w]|\d)$/.exec(written) ?? [];
  if (key === undefined || MODIFIERS.includes(key)) return null;
  const given = before.split("-").filter(Boolean);
  if (given.some((one) => !MODIFIERS.includes(one)) || new Set(given).size !== given.length) return null;
  return [...MODIFIERS.filter((one) => given.includes(one)), key].join("-");
}

const sameChord = (one, other) => chordOf(one) === chordOf(other);

/** keys.json with the shortcut `from` of a section moved to `to`, or taken out when `to` is null; `to` loses what it did there. */
export function changedKeys(text, { section, from, to }) {
  let current;
  try {
    current = JSON.parse(text ?? "");
  } catch {
    throw new Error("keys.json n'est pas du JSON valide : corrige-le d'abord.");
  }
  const own = current[section] ?? {};
  const written = Object.keys(own).find((one) => one === from) ?? Object.keys(own).find((one) => sameChord(one, from));
  if (written === undefined) throw new Error("Ce raccourci n'est pas écrit dans keys.json : Herdr l'apporte lui-même.");
  const entries = Object.entries(own).filter(([one]) => one === written || to === null || !sameChord(one, to)).flatMap(([one, action]) => (one !== written ? [[one, action]] : to === null ? [] : [[to, action]]));
  return `${JSON.stringify({ ...current, [section]: Object.fromEntries(entries) }, null, 2)}\n`;
}

/** Who already answers to `chord`: in the same section, which would lose it, or in one that shows at the same time. */
export function keyConflicts(bindings, section, chord) {
  const meets = (other) => other === section || !(other.startsWith("layout:") && section.startsWith("layout:"));
  return bindings.filter((one) => sameChord(one.keys, chord) && meets(one.section)).map((one) => ({ title: sectionTitle(one.section), action: one.action, isSame: one.section === section }));
}

// ── What programs answer ──────────────────────────────────────────────────

/** The accounts `gh auth status` names, by host; the lines with a token are not read. */
export function githubAccounts(said) {
  const accounts = [];
  for (const line of said.split("\n")) {
    const [, isIn, host, name] = /^\s*\S\s+(?:(Logged in)|Failed to log in) to (\S+) (?:account|as) (\S+)/.exec(line) ?? [];
    if (name) accounts.push({ name, host, isValid: Boolean(isIn), isActive: false });
    else if (/Active account: true/.test(line) && accounts.length > 0) accounts.at(-1).isActive = true;
  }
  return accounts;
}

const INSTALL_GIVES_UP_MS = 10 * 60 * 1000;
/** Where an install is, from its log. One that never says its end is over after ten minutes. */
export function installState(log, now) {
  const text = log ?? "";
  const startedAt = Number(/^install-start (\d+)$/m.exec(text)?.[1] ?? 0) * 1000;
  const code = /^install-exit (\d+)$/m.exec(text)?.[1];
  const lastLines = text.replace(/\u001b\[[0-9;]*m/g, "").split("\n").filter((line) => line && !line.startsWith("install-")).slice(-4).join("\n");
  return { isRunning: code === undefined && now - startedAt < INSTALL_GIVES_UP_MS, code: code === undefined ? null : Number(code), lastLines };
}

/** « 2.1.355 (Claude Code) » against « 2.1.360 »: whether the second is newer. */
export function isNewer(installed, latest) {
  const numbers = (text) => (/\d+(?:\.\d+)*/.exec(text ?? "")?.[0] ?? "0").split(".").map(Number);
  const [now, next] = [numbers(installed), numbers(latest)];
  const at = next.findIndex((number, index) => number !== (now[index] ?? 0));
  return at >= 0 && next[at] > (now[at] ?? 0);
}

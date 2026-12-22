// The person's choices that live in this window rather than in the engine: one table says each one's name, first
// value, options and place in the settings. No host call here.
//
// `acts`: a view reads it today. While false, the settings page and its search leave it out; whoever makes a view
// read it turns it to true here, and the row appears. `needs`: the block of the layout without which it does nothing.

/**
 * @typedef {{ name: string, first: unknown, acts: boolean, needs?: string, section: string, group: number, title: string, detail: string, words: string,
 *   options?: { id: unknown, label: string, detail?: string }[] }} Preference  without `options`, a yes or no
 */

const PANEL_OR_MAIN = [{ id: "panel", label: "Dans le panneau" }, { id: "main", label: "À la place du fil" }];

/** @type {Preference[]} */
export const PREFERENCES = [
  // Général
  { name: "timeFormat", first: "24", acts: true, section: "general", group: 0, title: "Format de l'heure", detail: "Dans les conversations et les listes.", words: "horloge 12 24 heures am pm", options: [{ id: "24", label: "24 heures (14:05)" }, { id: "12", label: "12 heures (2:05 PM)" }] },
  { name: "alertsFor", first: "all", acts: true, section: "general", group: 1, title: "Quand prévenir", detail: "Un thread a besoin de toi quand il attend une réponse ou échoue.", words: "alerte notification attend besoin", options: [{ id: "all", label: "Fini ou en attente" }, { id: "needs", label: "Seulement s'il a besoin de toi" }] },
  { name: "confirmTerminalEnd", first: true, acts: true, section: "general", group: 2, title: "Confirmer la fermeture d'un terminal", detail: "Seulement quand un programme y tourne encore.", words: "arrêter shell question" },
  { name: "confirmUnpin", first: false, acts: true, section: "general", group: 2, title: "Confirmer le retrait d'une épingle", detail: "Une question avant de désépingler un thread.", words: "épingler question" },
  { name: "confirmArchive", first: false, acts: true, section: "general", group: 2, title: "Confirmer l'archivage", detail: "Une question avant d'archiver un thread.", words: "archiver question" },
  { name: "sidebarEntries", first: null, acts: true, section: "general", group: 3, title: "Entrées de la barre latérale", detail: "Les pages montrées en bas de la barre.", words: "pull requests issues usage tâches masquer menu" },
  { name: "workingSection", first: true, acts: true, section: "general", group: 3, title: "Section « En cours »", detail: "Les threads qui travaillent s'y rangent, puis reviennent en tête.", words: "sidebar groupe travaille" },
  { name: "projectOrder", first: "recent", acts: true, section: "general", group: 3, title: "Ordre des projets", detail: "Dans la barre latérale et les menus.", words: "trier classement", options: [{ id: "recent", label: "Le plus récent d'abord" }, { id: "name", label: "Par nom" }] },
  // Apparence
  { name: "codeFont", first: null, acts: true, section: "appearance", group: 1, title: "Police des fichiers et des modifications", detail: "Dans le panneau. Sans choix, celle des terminaux.", words: "code monospace caractères diff éditeur" },
  { name: "wrapLines", first: true, acts: true, section: "appearance", group: 1, title: "Retour à la ligne dans les fichiers", detail: "Pour chaque fichier ouvert. Le bouton au-dessus du fichier le change pour lui seul.", words: "couper lignes longues défiler code" },
  { name: "chatWidth", first: 736, acts: true, section: "appearance", group: 0, title: "Largeur de la conversation", detail: "Le texte garde cette largeur au plus.", words: "colonne fil étroit large", options: [{ id: 640, label: "Étroite" }, { id: 736, label: "Normale" }, { id: 920, label: "Large" }, { id: 1400, label: "Pleine" }] },
  { name: "motion", first: 140, acts: true, section: "appearance", group: 0, title: "Durée des animations", detail: "Le glissement des interrupteurs.", words: "mouvement transition vitesse", options: [{ id: 0, label: "Aucune" }, { id: 80, label: "Courte" }, { id: 140, label: "Normale" }, { id: 260, label: "Lente" }] },
  { name: "composerFont", first: "interface", acts: true, section: "appearance", group: 1, title: "Police du message", detail: "Celle du texte que tu écris.", words: "composeur caractères saisie", options: [{ id: "interface", label: "Celle de l'interface" }, { id: "code", label: "Celle du code" }] },
  { name: "threadPlaceShown", first: true, acts: true, section: "appearance", group: 0, title: "Branche et worktree sur chaque thread", detail: "Dans la barre latérale.", words: "ligne sidebar dossier" },
  { name: "composerPlaceShown", first: false, acts: true, section: "appearance", group: 0, title: "Branche et worktree sous le message", detail: "Toujours visibles, pas seulement dans un nouveau thread.", words: "composeur dossier" },
  { name: "groupTint", first: true, acts: true, section: "appearance", group: 0, title: "Fond coloré des groupes", detail: "Dans la barre latérale.", words: "couleur teinte sidebar" },
  { name: "effortLook", first: "text", acts: true, section: "appearance", group: 0, title: "Affichage de l'effort", detail: "Sous le message.", words: "réflexion symbole", options: [{ id: "text", label: "En toutes lettres" }, { id: "symbol", label: "Un symbole" }] },
  // Conversation
  { name: "sendKey", first: "enter", acts: true, section: "chat", group: 0, title: "Touche Entrée", detail: "L'autre geste se fait avec ⌘.", words: "envoyer ligne retour clavier", options: [{ id: "enter", label: "Envoie le message" }, { id: "newline", label: "Ajoute une ligne" }] },
  { name: "whenBusy", first: "queue", acts: true, section: "chat", group: 0, title: "Message écrit pendant un tour", detail: "L'autre choix reste possible au moment d'envoyer.", words: "file attente orienter steer", options: [{ id: "queue", label: "Attend la fin du tour" }, { id: "steer", label: "Oriente Claude tout de suite" }] },
  { name: "shrinkImages", first: false, acts: true, section: "chat", group: 0, title: "Réduire les images jointes", detail: "À 2000 px au plus grand côté, dans une copie.", words: "capture taille poids" },
  { name: "skillsInSlash", first: true, acts: true, section: "chat", group: 0, title: "Skills dans le menu « / »", detail: "À la suite des commandes.", words: "commandes slash" },
  { name: "openAtLastSent", first: false, acts: true, section: "chat", group: 1, title: "Ouvrir au dernier message envoyé", detail: "Sinon un thread s'ouvre là où tu l'as laissé, ou à la fin.", words: "position défilement lecture" },
  { name: "titleShowsThread", first: true, acts: true, section: "chat", group: 1, title: "Thread dans le titre de la fenêtre", detail: "Son nom et son état, que lit aussi le sélecteur de fenêtres.", words: "barre titre état" },
  { name: "sideThreadIn", first: "panel", acts: true, needs: "side", section: "chat", group: 2, title: "Ouvrir une discussion annexe", detail: "Une copie de la conversation, pour une question à part.", words: "fork side question panneau", options: PANEL_OR_MAIN },
  // Diffs et pull requests
  { name: "pullOpensIn", first: "panel", acts: true, needs: "side", section: "review", group: 0, title: "Ouvrir une pull request ou une issue", detail: "Depuis un thread. Leur page garde la liste et les filtres.", words: "panneau page à côté", options: [{ id: "panel", label: "À côté du fil" }, { id: "page", label: "Dans leur page" }] },
  { name: "forgeLinksInApp", first: true, acts: true, section: "review", group: 0, title: "Suivre les liens de la forge dans l'app", detail: "Dans les pull requests, les issues et les fichiers. Les autres liens vont au navigateur.", words: "ouvrir lien navigateur github azure" },
  { name: "openOnDiff", first: false, acts: true, section: "review", group: 1, title: "Montrer les modifications", detail: "À la fin d'un tour qui a changé des fichiers.", words: "ouvrir seul automatique panneau diff" },
  { name: "openOnSubagent", first: false, acts: true, section: "review", group: 1, title: "Montrer les sous-agents", detail: "Quand Claude en lance un.", words: "ouvrir seul automatique panneau" },
  { name: "openOnPullRequest", first: false, acts: true, section: "review", group: 1, title: "Montrer la pull request", detail: "Quand la branche du thread en reçoit une.", words: "ouvrir seul automatique panneau" },
  { name: "mergeMethod", first: "last", acts: true, section: "review", group: 2, title: "Méthode de fusion", detail: "Celle proposée d'abord, quand le dépôt la permet.", words: "merge squash rebase fusionner", options: [{ id: "last", label: "La dernière utilisée" }, { id: "merge", label: "Commit de fusion" }, { id: "squash", label: "Un seul commit" }, { id: "rebase", label: "Rebase" }] },
  // Terminaux
  { name: "terminalShell", first: null, acts: true, section: "terminals", group: 0, title: "Shell des nouveaux terminaux", detail: "Ceux ouverts depuis le panneau. Les actions d'un projet gardent sh.", words: "zsh bash fish programme" },
  { name: "endWithThread", first: true, acts: true, section: "terminals", group: 0, title: "Fermer les terminaux au repos d'un thread classé", detail: "Ceux ouverts depuis ce thread, quand plus rien n'y tourne.", words: "ranger classer archiver shell" },
];

export const preferenceNamed = (name) => PREFERENCES.find((one) => one.name === name);

/** The value to use for `kept`, what was saved once: the first one when an option has gone since. */
export function valueOf(preference, kept) {
  if (kept === undefined) return preference.first;
  if (preference.options) return preference.options.some(({ id }) => id === kept) ? kept : preference.first;
  return typeof preference.first === "boolean" && typeof kept !== "boolean" ? preference.first : kept;
}

/** Whether the settings offer it. `hasBlock(id)`: the layout shown holds that block. */
export const isOffered = ({ acts, needs = null }, hasBlock) => acts && (needs === null || hasBlock(needs));

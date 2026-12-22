// Made-up projects and threads for fake-engine.js: every thread status, item kind, request and pull request state.

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const DIFF = {
  path: "src/planning/creneaux.ts", added: 6, removed: 3,
  hunks: [{
    header: "@@ -41,9 +41,12 @@ export function creneauxLibres(",
    lines: [
      { sign: " ", text: "  const ouverture = heureLocale(cabinet.ouverture, cabinet.fuseau);" },
      { sign: "-", text: "  const fin = new Date(ouverture.getTime() + DUREE_JOURNEE);" },
      { sign: "-", text: "  while (debut < fin) {" },
      { sign: "+", text: "  const fin = heureLocale(cabinet.fermeture, cabinet.fuseau);" },
      { sign: "+", text: "  if (fin <= ouverture) return [];" },
      { sign: "+", text: "" },
      { sign: "+", text: "  while (debut.getTime() + duree <= fin.getTime()) {" },
      { sign: " ", text: "    creneaux.push({ debut, fin: ajouteMinutes(debut, duree) });" },
      { sign: "-", text: "    debut = ajouteMinutes(debut, 30);" },
      { sign: "+", text: "    debut = ajouteMinutes(debut, cabinet.pas);" },
      { sign: "+", text: "    if (creneaux.length > MAXIMUM) break;" },
      { sign: " ", text: "  }" },
    ],
  }],
};

const ANSWER = `Le décalage vient du **changement d'heure** : la fin de journée était calculée en ajoutant 10 h à l'ouverture, au lieu de lire l'heure de fermeture dans le fuseau du cabinet.

Ce que j'ai changé :

- \`creneauxLibres\` lit la fermeture avec \`heureLocale\`, comme l'ouverture
- le dernier créneau ne déborde plus après la fermeture
- le pas vient du réglage du cabinet, plus de 30 minutes en dur

\`\`\`ts
const fin = heureLocale(cabinet.fermeture, cabinet.fuseau);
if (fin <= ouverture) return [];
\`\`\`

| Cas | Avant | Après |
|---|---|---|
| Heure d'été | 1 h de trop | correct |
| Fermeture à 12 h | créneau à 12 h | 11 h 30 |

Les 14 tests passent, voir [le journal](https://example.com/journal).`;

const PLAN = `# Extraire le calcul des créneaux

1. Déplacer \`creneauxLibres\` dans \`src/planning/creneaux.ts\`
2. Lire l'ouverture et la fermeture dans le fuseau du cabinet
3. Couvrir les deux changements d'heure par des tests

Le reste du module garde sa signature.`;

const SENTENCE = "La bascule de cette table a demandé une copie complète, puis un contrôle ligne à ligne avant de rouvrir les écritures. ";
/** Three shapes of a long answer: with headings, a single list, a single paragraph. */
const LONG_REPORT = Array.from({ length: 24 }, (_, index) => `## Étape ${index + 1}\n\n${SENTENCE.repeat(4)}\n\n- durée : ${index + 3} min\n- lignes : **${(index + 1) * 1200}**`).join("\n\n");
const LONG_LIST = Array.from({ length: 120 }, (_, index) => `- **Table ${index + 1}** : ${SENTENCE}`).join("\n");
const LONG_PARAGRAPH = `Début du long paragraphe. ${SENTENCE.repeat(90)}Fin du long paragraphe.`;

export function fakeWorld(now) {
  const at = (ago) => new Date(now - ago).toISOString();
  const models = [
    { id: "claude-opus-5-6", name: "Opus 5.6", description: "Le plus capable pour le travail long", efforts: ["low", "medium", "high", "xhigh", "max"], supportsFast: true },
    { id: "claude-sonnet-5-6", name: "Sonnet 5.6", description: "Rapide et équilibré", efforts: ["low", "medium", "high"], supportsFast: false },
    { id: "claude-haiku-5-5", name: "Haiku 5.5", description: "Le plus rapide", efforts: [], supportsFast: false },
  ];
  const project = (id, name, extra = {}) => ({ id, name, folder: `/Users/exemple/Code/${name}`, configDir: "/Users/exemple/.claude", repository: { host: "github", owner: "exemple", name, url: `https://github.com/exemple/${name}` }, defaults: { model: null, effort: null, runtimeMode: null, interactionMode: null, newThreadIn: null }, pinned: false, hidden: false, scripts: [], updatedAt: at(0), ...extra });
  const projects = [
    project("agenda", "agenda", { scripts: [{ id: "dev", name: "Serveur de développement", command: "npm run dev", icon: "play" }, { id: "test", name: "Tests", command: "npm test", icon: "flask" }] }),
    project("facturation", "facturation"),
    project("site", "site-vitrine"),
  ];
  const thread = (id, title, status, extra = {}) => ({
    id, project: "agenda", title, folder: "/Users/exemple/Code/agenda", worktree: false, branch: "main", model: "claude-opus-5-6", effort: "high",
    runtimeMode: "acceptEdits", interactionMode: "build", status, unread: false, pinnedAt: null, settledAt: null, snoozedUntil: null, archivedAt: null,
    parent: null, queued: 0, runningSubagents: 0, pullRequest: null, fast: false, watch: null, limit: null, resumeAtReset: false, group: null, issues: [], linkedPullRequests: [], createdAt: at(3 * HOUR), updatedAt: at(5 * MINUTE), ...extra,
  });
  const pullRequest = (number, title, state, checks) => ({ number, title, url: `https://github.com/exemple/agenda/pull/${number}`, state, checks });
  const threads = [
    thread("t-work", "Corriger les créneaux au changement d'heure", { kind: "working", since: at(102000) }, { pinnedAt: at(DAY), linkedPullRequests: [{ ...pullRequest(117, "Fuseau du cabinet dans les réglages", "merged", "none"), project: "agenda" }], issues: [{ project: "agenda", number: 91, title: "Créneaux décalés d'une heure", url: "https://github.com/exemple/agenda/issues/91", state: "open" }], branch: "fix/creneaux-heure-ete", worktree: true, folder: "/Users/exemple/worktrees/agenda/fix-creneaux", queued: 2, runningSubagents: 2, updatedAt: at(2000), pullRequest: pullRequest(128, "Lire l'heure de fermeture dans le fuseau du cabinet", "open", "pending") }),
    thread("t-approval", "Mettre à jour les dépendances de sécurité", { kind: "waiting", since: at(4 * MINUTE), for: "approval" }, { project: "facturation", branch: "chore/deps" }),
    thread("t-question", "Choisir le format des exports comptables", { kind: "waiting", since: at(9 * MINUTE), for: "answer" }, { project: "facturation", branch: "feat/exports", model: "claude-sonnet-5-6" }),
    thread("t-plan", "Extraire le calcul des créneaux dans un module", { kind: "waiting", since: at(14 * MINUTE), for: "plan" }, { interactionMode: "plan", branch: "refactor/creneaux" }),
    thread("t-trust", "Ajouter la page des tarifs", { kind: "waiting", since: at(MINUTE), for: "trust" }, { project: "site", branch: "main", updatedAt: at(MINUTE) }),
    thread("t-elsewhere", "Relire le guide d'installation", { kind: "elsewhere", since: at(20 * MINUTE), terminal: "t12", activity: "working" }, { project: "site" }),
    thread("t-compact", "Migrer les vues du tableau de bord", { kind: "compacting", since: at(12000) }, { project: "site", branch: "feat/tableau" }),
    thread("t-done", "Ajouter la recherche par patient", { kind: "idle" }, { group: "g-recherche", unread: true, updatedAt: at(22 * MINUTE), branch: "feat/recherche", pullRequest: pullRequest(126, "Recherche par patient", "open", "passing") }),
    thread("t-failed", "Importer les factures de novembre", { kind: "failed", at: at(HOUR), message: "La limite de 5 heures est atteinte. Elle se remet à zéro à 16:00." }, { limit: { at: at(HOUR), window: "5 heures", resetsAt: new Date(now + 2 * HOUR).toISOString(), resumesAt: null }, project: "facturation", updatedAt: at(HOUR), pullRequest: pullRequest(84, "Import de novembre", "draft", "failing") }),
    thread("t-idle", "Renommer les composants du formulaire de contact", { kind: "idle" }, { project: "site", updatedAt: at(3 * HOUR), branch: null }),
    thread("t-side", "Pourquoi le fuseau est-il lu deux fois ?", { kind: "idle" }, { group: "g-recherche", parent: "t-work", updatedAt: at(4 * HOUR) }),
    thread("t-snooze", "Nettoyer les anciens rendez-vous", { kind: "idle" }, { snoozedUntil: new Date(now + 5 * HOUR).toISOString(), updatedAt: at(DAY) }),
    thread("t-settled", "Afficher les jours fériés", { kind: "idle" }, { settledAt: at(2 * DAY), updatedAt: at(2 * DAY), pullRequest: pullRequest(119, "Jours fériés", "merged", "none") }),
    thread("t-long", "Rédiger le compte rendu de la migration", { kind: "idle" }, { project: "site", updatedAt: at(6 * HOUR) }),
    thread("t-settled2", "Réparer le lien du pied de page", { kind: "idle" }, { project: "site", settledAt: at(9 * DAY), updatedAt: at(9 * DAY) }),
  ];
  const held = threads.find(({ id }) => id === "t-done");
  held.watch = { project: "agenda", number: 126, title: "Recherche par patient", url: "https://github.com/exemple/agenda/pull/126", since: at(HOUR), readAt: at(2 * MINUTE), problem: null, news: { message: "news-1", at: at(3 * MINUTE), waitsFor: "person", why: "Ce thread travaille sans demander d'autorisation : confirme avant que Claude reparte." } };
  held.queued = 1;
  const settings = { defaultModel: "claude-opus-5-6", defaultEffort: "high", defaultRuntimeMode: "acceptEdits", newThreadIn: "checkout", worktreesFolder: "/Users/exemple/worktrees", settleAfterDays: 7, settleWhenMerged: true, resumeAtReset: false, snoozeUntilReset: false, details: { visible: {}, order: [] }, confirmDelete: true };
  const accounts = [{ configDir: "/Users/exemple/.claude", name: "Travail", email: "prenom@example.com", plan: "Max", readAt: at(MINUTE), problem: null, models, windows: [
    { id: "five_hour", label: "5 heures", usedPercent: 62, resetsAt: new Date(now + 2 * HOUR).toISOString() },
    { id: "seven_day", label: "7 jours", usedPercent: 84, resetsAt: new Date(now + 3 * DAY).toISOString() },
    { id: "seven_day_opus", label: "7 jours · Opus", usedPercent: 31, resetsAt: new Date(now + 3 * DAY).toISOString() },
  ] }];

  let made = 0;
  const item = (kind, fields, ago) => ({ id: `i${++made}`, rev: 1, at: at(ago), turn: "1", kind, ...fields });
  const tool = (name, title, detail, fields = {}) => item("tool", { tool: name, title, detail, status: "done", input: {}, output: "", diff: null, durationMs: 420, subagent: null, ...fields }, 90000);
  const emptyDetail = (summary) => ({ summary, order: [], items: [], hasOlder: false, requests: [], queue: [], tasks: [], subagents: [], context: null, totals: { costUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, durationMs: 0, turns: 0 }, commands, mcpServers: [], background: [], suggestion: null });
  const commands = [
    { name: "compact", description: "Résumer la conversation pour libérer du contexte", argumentHint: "[consigne]" },
    { name: "review", description: "Relire une pull request", argumentHint: "[numéro]" },
    { name: "simplify", description: "Simplifier le code modifié", argumentHint: "" },
    { name: "init", description: "Écrire le CLAUDE.md du projet", argumentHint: "" },
  ];
  const context = { usedTokens: 84200, maxTokens: 200000, percent: 42, autoCompactAt: 167000, readAt: at(3000), categories: [
    { name: "Messages", tokens: 52100, kind: "used" }, { name: "Outils système", tokens: 14800, kind: "used" }, { name: "Prompt système", tokens: 6300, kind: "used" },
    { name: "Fichiers mémoire", tokens: 5900, kind: "used" }, { name: "Skills", tokens: 5100, kind: "used" }, { name: "Outils MCP", tokens: 21000, kind: "deferred" },
    { name: "Marge de compaction", tokens: 33000, kind: "buffer" }, { name: "Libre", tokens: 82800, kind: "free" },
  ] };
  const first = [
    item("user", { text: "Les patients voient un créneau d'une heure trop tard depuis le passage à l'heure d'été. Peux-tu trouver pourquoi et corriger ?", attachments: [{ name: "capture-agenda.png", path: process.env.FAKE_IMAGE ?? "/Users/exemple/Desktop/capture-agenda.png", kind: "image" }] }, 9 * MINUTE),
    item("thinking", { text: "Le symptôme est un décalage d'une heure. Je regarde d'abord comment la fin de journée est calculée.", streaming: false, durationMs: 4200 }, 8 * MINUTE),
    tool("Grep", "Recherche", "DUREE_JOURNEE dans src", { output: "src/planning/creneaux.ts:42\nsrc/planning/index.ts:7" }),
    tool("Read", "Lecture", "src/planning/creneaux.ts", { output: "export function creneauxLibres(cabinet, jour) {\n  …\n}" }),
    item("assistant", { markdown: "La fin de journée est calculée en durée fixe. Je corrige et j'ajoute les cas des deux changements d'heure.", streaming: false }, 7 * MINUTE),
    tool("Edit", "Modification", "src/planning/creneaux.ts", { diff: DIFF }),
    tool("Bash", "Commande", "npm test -- creneaux", { output: "✓ lit la fermeture dans le fuseau (3 ms)\n✓ heure d'été (1 ms)\n✗ heure d'hiver\n  attendu 17:00, reçu 18:00", status: "failed", durationMs: 3400 }),
    tool("Edit", "Modification", "src/planning/fuseau.ts", { diff: { ...DIFF, path: "src/planning/fuseau.ts", added: 2, removed: 1 } }),
    tool("Bash", "Commande", "npm test -- creneaux", { output: "Tests: 14 passed, 14 total", durationMs: 3100 }),
    item("assistant", { markdown: ANSWER, streaming: false }, 5 * MINUTE),
    item("turnEnd", { durationMs: 214000, costUsd: 0.42, files: [{ path: "src/planning/creneaux.ts", added: 6, removed: 3 }, { path: "src/planning/fuseau.ts", added: 2, removed: 1 }, { path: "test/creneaux.test.ts", added: 48, removed: 0 }] }, 5 * MINUTE),
    item("notice", { tone: "info", text: "Conversation compactée : 142k jetons résumés en 9k." }, 4 * MINUTE),
    item("user", { text: "Parfait. Vérifie aussi l'export iCal, il lit peut-être la même constante.", attachments: [] }, 102000),
    item("thinking", { text: "**Vérifier l'export iCal**\nIl importe DUREE_JOURNEE depuis planning/index.", streaming: false, durationMs: 2100 }, 100000),
    tool("Read", "Lecture", "src/export/ical.ts"),
    tool("Agent", "Sous-agent", "Chercher les autres usages de la constante", { status: "running", durationMs: null, subagent: "a1" }),
    tool("Bash", "Commande", "npm test -- ical --watch=false", { status: "running", durationMs: null }),
  ];
  const detailOf = (id, items, extra = {}) => [id, { ...emptyDetail(threads.find((one) => one.id === id)), items, order: items.map((one) => one.id), context, totals: { costUsd: 1.87, inputTokens: 41200, outputTokens: 18900, cacheReadTokens: 1240000, durationMs: 612000, turns: 4 }, mcpServers: [{ name: "github", status: "connected" }, { name: "linear", status: "needs-auth" }], ...extra }];
  const short = (text) => [item("user", { text, attachments: [] }, 15 * MINUTE), item("assistant", { markdown: "Je regarde le dépôt avant de répondre.", streaming: false }, 14 * MINUTE)];
  const details = new Map([
    detailOf("t-work", first, {
      background: [
        { id: "w1", kind: "shell", title: "Serveur de développement", command: "npm run dev", state: "running", startedAt: at(80000), endedAt: null },
        { id: "w2", kind: "monitor", title: "Attendre la fin des tests", command: "until grep -q fini tests.log; do sleep 1; done", state: "done", startedAt: at(70000), endedAt: at(30000) },
      ],
      queue: [{ id: "q1", text: "Ensuite, mets à jour le CHANGELOG.", attachments: [], at: at(30000) }, { id: "q2", text: "Et ouvre la pull request quand tout passe.", attachments: [], at: at(20000) }],
      tasks: [{ id: "1", text: "Trouver l'origine du décalage", state: "done" }, { id: "2", text: "Corriger creneauxLibres", state: "done" }, { id: "3", text: "Vérifier l'export iCal", state: "running" }, { id: "4", text: "Mettre à jour le CHANGELOG", state: "pending" }],
      subagents: [
        { id: "a1", name: "Explore", description: "Chercher les autres usages de la constante", state: "running", startedAt: at(60000), endedAt: null, tokens: 23100, toolUses: 9, lastActivity: "Lecture de src/export/pdf.ts" },
        { id: "a2", name: "Explore", description: "Lister les tests de fuseau", state: "done", startedAt: at(90000), endedAt: at(40000), tokens: 11800, toolUses: 4, lastActivity: "" },
      ],
    }),
    detailOf("t-approval", short("Mets à jour les dépendances signalées par l'audit."), {
      requests: [
        { id: "r1", subagent: "b1", kind: "approval", tool: "Bash", title: "Lancer une commande", detail: "npm audit fix --omit=dev && npm test", diff: null, canAlways: true, always: ["autoriser sans demander Bash(npm audit:*), pour toi, dans ce projet (.claude/settings.local.json)"], input: [{ name: "command", value: "npm audit fix --omit=dev && npm test", leftOut: 0 }, { name: "timeout", value: "120000", leftOut: 0 }] },
        { id: "r4", subagent: null, kind: "approval", tool: "Edit", title: "Modifier un fichier", detail: "package.json", diff: null, canAlways: false, always: [], input: [] },
        { id: "r5", subagent: null, kind: "approval", tool: "mcp__courrier__envoyer", title: "Courrier : envoyer", detail: "", diff: null, canAlways: true, always: ["autoriser sans demander mcp__courrier__envoyer, quoi qu'il fasse, dans tous tes projets"], input: [{ name: "à", value: "compta@example.com", leftOut: 0 }, { name: "objet", value: "Factures de novembre", leftOut: 0 }, { name: "texte", value: "Bonjour,\nVoici les factures.", leftOut: 0 }] },
      ],
      subagents: [{ id: "b1", name: "general-purpose", description: "Corriger les failles signalées", state: "running", startedAt: at(120000), endedAt: null, tokens: 9100, toolUses: 6, lastActivity: "Attend une autorisation" }],
    }),
    detailOf("t-question", short("Prépare l'export pour le comptable."), { requests: [{ id: "r2", subagent: null, kind: "question", questions: [
      { header: "Format", question: "Quel format le comptable attend-il ?", multiple: false, options: [{ label: "FEC", description: "Le format légal des écritures comptables", preview: null }, { label: "CSV", description: "Une ligne par facture, séparateur point-virgule", preview: null }, { label: "Les deux", description: "FEC et CSV dans une archive", preview: null }] },
      { header: "Période", question: "Quelles périodes exporter ?", multiple: true, options: [{ label: "Mois en cours", description: "", preview: null }, { label: "Trimestre", description: "", preview: null }] },
    ] }] }),
    detailOf("t-plan", [...short("Fais un plan pour sortir le calcul des créneaux."), item("plan", { markdown: PLAN, state: "proposed" }, 13 * MINUTE)], { requests: [{ id: "r3", subagent: null, kind: "plan", markdown: PLAN }] }),
    detailOf("t-trust", [item("user", { text: "Ajoute la page des tarifs.", attachments: [] }, MINUTE)], { requests: [{ id: "r9", subagent: null, kind: "trust", folder: "/Users/exemple/Code/site-vitrine", differs: [],
      hooks: [{ event: "SessionStart", matcher: "", command: "./scripts/prepare.sh --silencieux", file: ".claude/settings.json" }], helpers: [],
      servers: [{ name: "figma", command: "npx figma-mcp", env: ["FIGMA_KEY"], needsApproval: true, file: ".mcp.json" }],
      permissions: [{ effect: "allow", rule: "Bash(npm run:*)", file: ".claude/settings.json" }], env: [], plugins: [], instructions: ["CLAUDE.md"], others: [], unreadable: [] }] }),
    detailOf("t-elsewhere", short("Relis le guide et signale ce qui n'est plus vrai.")),
    detailOf("t-failed", [...short("Importe les factures de novembre."), item("notice", { tone: "error", text: "La limite de 5 heures est atteinte. Elle se remet à zéro à 16:00." }, HOUR)]),
    detailOf("t-done", short("Ajoute la recherche par patient."), { queue: [{ id: "news-1", automatic: "watch", attachments: [], at: at(3 * MINUTE), text: "Nouvelles de la pull request #126 :\n\n- le check « test (node 24) » est en échec\n- Camille a commenté src/recherche.ts, ligne 40 : « le tri ignore les accents »" }] }),
    detailOf("t-idle", short("Renomme les composants du formulaire."), { suggestion: "Lance les tests du formulaire et corrige ce qui casse." }),
    detailOf("t-long", [
      item("user", { text: "Écris le compte rendu complet.", attachments: [] }, 7 * HOUR),
      item("assistant", { markdown: LONG_REPORT, streaming: false }, 7 * HOUR),
      item("assistant", { markdown: LONG_PARAGRAPH, streaming: false }, 6 * HOUR),
      item("assistant", { markdown: LONG_LIST, streaming: false }, 6 * HOUR),
    ]),
  ]);
  return {
    shell: { projects, threads, models, accounts, settings, groups: [{ id: "g-recherche", name: "Recherche de patients", createdAt: at(DAY) }] }, details, emptyDetail, clones: [], unknownTopics: new Set(), offered: { agenda: [{ name: "Préparer le worktree", command: "npm ci && cp ../.env.example .env", icon: "play", runAt: "worktree", approved: false }] },
    git: { status: { branch: "fix/creneaux-heure-ete", upstream: "origin/fix/creneaux-heure-ete", ahead: 2, behind: 0, added: 56, removed: 4, files: [{ path: "src/planning/creneaux.ts", state: "M" }, { path: "src/planning/fuseau.ts", state: "M" }, { path: "test/creneaux.test.ts", state: "A" }] }, pullRequest: threads[0].pullRequest },
    pull: {
      ...threads[0].pullRequest, project: "agenda", host: "github", repository: "exemple/agenda", headBranch: "fix/creneaux-heure-ete", baseBranch: "main", mergeable: "yes", body: "", headSha: "abc", reviewers: [], actions: ["merge"], blockedBy: null, mergeMethods: ["squash"],
      checkRuns: [["lint", "success"], ["test (node 24)", "failure"], ["build", "pending"], ["types", "success"]].map(([name, outcome]) => ({ id: name, name, group: "CI", outcome, description: null, required: true, url: `https://example.com/${name}`, startedAt: null, endedAt: null, hasLog: true })),
    },
    branches: [{ name: "main", worktree: "/Users/exemple/Code/agenda", current: true, remote: false }, { name: "fix/creneaux-heure-ete", worktree: "/Users/exemple/worktrees/agenda/fix-creneaux", current: false, remote: false }, { name: "feat/recherche", worktree: null, current: false, remote: false }, { name: "origin/feat/rappels", worktree: null, current: false, remote: true }],
    files: ["src/planning/creneaux.ts", "src/planning/fuseau.ts", "src/export/ical.ts", "src/export/pdf.ts", "test/creneaux.test.ts", "README.md"],
    subagents: {
      a1: [
        item("user", { text: "Cherche tous les usages de DUREE_JOURNEE hors de src/planning.", attachments: [] }, 60000),
        tool("Grep", "Recherche", "DUREE_JOURNEE dans src", { output: "src/export/ical.ts:12\nsrc/export/pdf.ts:31" }),
        item("assistant", { markdown: "Deux fichiers l'utilisent encore : `ical.ts` et `pdf.ts`. Je lis le second.", streaming: false }, 30000),
        tool("Read", "Lecture", "src/export/pdf.ts", { status: "running", durationMs: null }),
      ],
    },
    servers: [{ port: 5173, pid: 4242, url: "http://localhost:5173", program: "vite", folder: "/Users/exemple/Code/agenda", project: "agenda", thread: "t-work", terminal: null }],
    machine: { cpu: { usedPercent: 38, cores: 12, loadPerCore: 0.4, level: "none" }, memory: { usedBytes: 27e9, totalBytes: 36e9, level: "elevated" }, disk: { usedBytes: 700e9, freeBytes: 294e9, totalBytes: 994e9, level: "none" } },
  };
}

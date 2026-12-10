// What the panel draws under `herdr-app check`, where no agent runs: one agent in every state the
// Agents section knows (question, blocked, focused, done, idle, remote, offline), so the check
// renders every row, detail block, notice and fold.

const HOUR = 3600000;
const claude = { key: "claude", name: "Claude Code", icon: null, tint: false, tile: null, color: null, shell: false, agent: true };

const agent = (address, fields) => ({
  address, pane: `p-${address}`, space: "s1", space_name: "hc-layout", tab: `tab-${address}`, tab_index: 1, tab_name: "1",
  status: "working", since: 0, app: "claude-code", program: claude, title: "✳ Claude Code", pane_name: null, seq: 1,
  pinned: false, focused: false, report: null, ...fields,
});

export function checkSample(now) {
  const steps = (done, total, items) => ({ done, total, current: items[done] ?? null, currentIndex: done < total ? done : null, items: items.map((text, i) => ({ text, done: i < done })) });
  const checklist = ["Lire le format actuel", "Écrire le lexer", "Brancher le parseur", "Tests du lexer", "Tests du parseur", "Migration v1 vers v2"];
  const agents = [
    agent("t1", { status: "done", since: now - 3 * 60000 }),
    agent("t2", { status: "blocked", since: now - 60000, report: { message: "Autoriser « git push » ?" } }),
    agent("wsl/t3", { space: "s2", space_name: "eve", status: "working", since: now - 12 * 60000, focused: true }),
    agent("t4", { status: "done", since: now - 2 * HOUR }),
    agent("t5", { status: "idle", since: now - 2 * HOUR, title: "~/Code/eve" }),
    agent("t6", { status: "idle", since: now - 3 * HOUR }),
    agent("t7", { status: "working", since: now - 40 * 60000 }),
    agent("t8", { status: "idle", since: now - 5 * HOUR }),
  ];
  const entry = (fields) => ({ machine: "", sessionId: null, bindingSource: "startup", title: null, steps: null, report: null, reportAt: null, ask: null, askAt: null, readError: null, ...fields });
  const model = {
    t1: entry({ sessionId: "s-t1", title: "Refonte du parseur de contrat", steps: steps(4, 6, checklist), ask: "Je garde l'ancien format en lecture pour les tâches v1, ou je migre tout au premier chargement ?", askAt: now - 3 * 60000, report: { lines: ["Parseur réécrit avec un lexer à part.", "Tests 4/9 verts."], truncated: false }, reportAt: now - 9 * 60000 }),
    t2: entry({ sessionId: "s-t2", bindingSource: "clear", title: "Export CSV des tâches", steps: steps(2, 6, checklist) }),
    "wsl/t3": entry({ machine: "wsl", sessionId: "s-t3", title: "Cockpit : section Disques", steps: steps(5, 6, checklist) }),
    t4: entry({ sessionId: "s-t4", title: "Hook SessionStart", report: { lines: ["Hook installé et testé sur ~/.claude"], truncated: false }, reportAt: now - 2 * HOUR }),
    t5: entry({ sessionId: null }),
    t6: entry({ sessionId: "s-t6", readError: "fichier de plus de 1 Mio" }),
    t7: entry({ sessionId: "s-t7", title: "Migration tasks.json v2", steps: steps(3, 3, checklist.slice(0, 3)) }),
  };
  const hook = { "": { dirs: [{ path: "/Users/x/.claude/settings.json", installed: false }] } };
  return {
    agents, model, hook, offline: ["wsl"], expanded: ["t1", "t4", "t5"], hovered: "t7", ghost: "t9",
    tasks: sampleTasks(now), hoveredTask: "|16", openTask: "|17", targetMachine: null, targetAway: false,
    tasksView: { checkStates: true, cardStates: sampleCards() },
    terminals: [], launches: sampleLaunches(now), requests: {},
    // Rows drawn as hovered, so every status button is built: Pause (calm and armed), Relancer,
    // Reprendre, Nettoyer; and the rows that carry a Nettoyer card.
    // Done tasks 40 and 41 kept their worktree: 40 hovered (Nettoyer), 41 at rest (« worktree restant »).
    hoveredTasks: ["|12", "|15", "|9", "|11", "|40"], armedPause: "|15", cardTasks: Object.keys(sampleCards()),
    leftovers: { "|40": true, "|41": true },
    ...sampleDisks(now),
  };
}

// One Disques row in every state: green (read 12 min ago, so the title says how old), yellow,
// red, failed, first read and offline.
function sampleDisks(now) {
  const read = (freeBytes, minutesAgo, error = "") => ({ totalBytes: 494e9, freeBytes, at: now - minutesAgo * 60000, error });
  return {
    machines: [
      { name: null, layout: "ready" }, { name: "eve", layout: "ready" }, { name: "vps", layout: "ready" },
      { name: "pc", layout: "ready" }, { name: "nas", layout: "loading" }, { name: "wsl", layout: "unavailable" },
    ],
    disks: { "": read(142e9, 12), eve: read(38e9, 1), vps: read(12e9, 1), pc: { totalBytes: null, freeBytes: null, at: null, error: "ni sh ni PowerShell ne répondent" } },
  };
}

// One Nettoyer card in each phase, on the paused tasks 30 to 37: 31 offers to delete a branch that
// holds commits found nowhere else, 36 one that is pushed.
function sampleCards() {
  const files = [{ code: "M", path: "src/parser.ts" }, { code: "A", path: "src/lexer.ts" }, { code: "??", path: "notes/bench.md" }, { code: "D", path: "old/format.ts" }];
  return {
    "|30": { phase: "checking", text: "Vérification du worktree…" },
    "|31": {
      phase: "clean", worktree: "/Users/x/.herdr/worktrees/hc-layout/feat-bench-parseur", keeps: "La branche feat/bench-parseur et ses commits restent.",
      ignored: "Ignorés par git, supprimés aussi : .env, node_modules/",
      deleteBranch: { branch: "feat/bench-parseur", risky: true, warning: "2 commits ne sont que sur feat/bench-parseur : supprimer la branche les perdrait." },
    },
    "|32": {
      phase: "dirty", title: "9 fichiers non commités · 1 commit hors branche", files, more: "+ 5 autres", worktree: "/w/hc-layout/feat-x",
      ignored: "Ignorés par git, supprimés aussi : .env, node_modules/, dist/ + 2 autres",
    },
    "|33": { phase: "in-place" },
    "|34": { phase: "running", text: "Suppression du worktree…" },
    "|35": { phase: "error", error: "Nettoyage impossible : git worktree remove a échoué." },
    "|36": {
      phase: "clean", worktree: "/Users/x/.herdr/worktrees/eve/test", keeps: "La branche test et ses commits restent.",
      deleteBranch: { branch: "test", risky: false, warning: null },
    },
    "|37": { phase: "gone", worktree: "/w/hc-layout/feat-x" },
  };
}

// The worker's progress: a pause under way, a failed reprise, a vanished worktree, a failed launch.
function sampleLaunches(now) {
  const entry = (id, kind, taskId, state, error = "") => ({ id, kind, machine: "", taskId, state, steps: [], error, startedAt: now - 1000, endedAt: null });
  return {
    a: entry("a", "pause", 14, "running"),
    b: entry("b", "resume", 9, "failed", "la tâche n'a pas de dossier."),
    c: entry("c", "resume", 11, "failed", "Le worktree a disparu : /w/hc-layout/feat-bench-parseur."),
    d: entry("d", "launch", 17, "failed", "le projet « eve » n'est pas déclaré."),
    e: { ...entry("e", "resume-all", null, "running"), steps: [{ key: "resume-all", state: "running", text: "Reprise 1/2…", error: "" }] },
  };
}

// Every Tâches state: a linked task, one whose agent ran /clear, one without agent, a brief opened,
// a proposal, paused, ideas, more than 20 done, a machine offline and one whose file does not parse.
function sampleTasks(now) {
  const iso = (ms) => new Date(ms).toISOString();
  const task = (id, status, fields = {}) => ({
    id, title: `Tâche ${id}`, brief: "", status, project: "", machine: "", branch: "", folder: "", sessionId: null, terminal: null,
    order: id, createdAt: iso(now - 2 * 86400000), updatedAt: iso(now - id * 60000), ...fields,
  });
  const closed = Array.from({ length: 22 }, (_, i) => task(40 + i, "closed", { title: `Tâche faite ${i + 1}` }));
  return {
    "": {
      state: "ready", error: "", everRead: true,
      tasks: [
        task(12, "running", { title: "Refonte du parseur de contrat", project: "hc-layout", branch: "feat/refonte-parseur", sessionId: "s-t1", terminal: "t1", folder: "/w/hc-layout/feat-refonte-parseur" }),
        task(14, "running", { title: "Export CSV des tâches", project: "hc-layout", branch: "feat/export-csv", sessionId: "s-old", terminal: "t2" }),
        task(9, "running", { title: "Nettoyage des routines", project: "hc-layout", branch: "feat/routines-clean" }),
        task(16, "todo", { title: "Ajouter le mode sombre au rapport", project: "eve" }),
        task(17, "todo", { title: "Corriger le cast de since", brief: "Le champ since arrive en secondes depuis les vieux cœurs." }),
        task(11, "paused", { title: "Bench du parseur", project: "hc-layout", branch: "feat/bench-parseur" }),
        task(21, "idea", { title: "Badge Dock pour les questions", addedBy: "s-t4", createdAt: iso(now - 3600000) }),
        task(15, "running", { title: "Migration tasks.json v2", project: "hc-layout", branch: "feat/tasks-v2", sessionId: "s-t7", terminal: "t7" }),
        ...[30, 31, 32, 33, 34, 35, 36, 37].map((id) => task(id, "paused", { title: `Tâche à nettoyer ${id}`, project: "hc-layout", branch: `feat/nettoyage-${id}`, sessionId: `s-${id}` })),
        ...closed,
      ],
    },
    wsl: { state: "offline", error: "wsl n'est pas connectée", everRead: true, tasks: [task(3, "todo", { title: "Lire le mergeStatus ADO", machine: "wsl" })] },
    nas: { state: "invalid", error: "Unexpected token } in JSON at position 12", everRead: true, tasks: [task(1, "todo", { title: "Ancienne tâche" })] },
  };
}

// What the launch dialog draws under `herdr-app check`: an issue whose repo no project declares,
// two projects, a known worktrees folder, and two launches (one under way, one failed).
export function launchSample() {
  const step = (key, state, text, error = "") => ({ key, state, text, error });
  return {
    target: { issue: { url: "https://github.com/j/x/issues/42", number: 42, title: "Le cast de since", machine: "", repo: "/Users/x/Code/x", prompt: "Traite l'issue https://github.com/j/x/issues/42" } },
    projects: {
      state: "ready", error: "", errors: ["Projet 3 : « name » manque."],
      projects: [
        { id: "hc", name: "hc-layout", repo: { "": "/Users/x/Code/hc-layout", wsl: "/home/x/hc-layout" }, subfolder: "", branchPrefix: "feat/", baseRef: "origin/main", worktree: true },
        { id: "eve", name: "eve", repo: { "": "/Users/x/Code/eve" }, subfolder: "", branchPrefix: "", baseRef: "origin/HEAD", worktree: false },
      ],
    },
    focused: { machine: "", folder: "/Users/x/Code/x" },
    place: { worktreesDirectory: "/Users/x/.herdr/worktrees", repoName: "x", branches: new Set(["issue-42-le-cast-de-since"]) },
    folderExists: false,
    entries: [
      { id: "r1", kind: "launch", taskId: 19, state: "running", steps: [step("task", "done", "Tâche 19 créée"), step("worktree", "done", "Worktree créé depuis origin/main"), step("space", "done", "Space « 19 · Le cast de since »"), step("agent", "running", "Claude démarre…")] },
      { id: "r2", kind: "launch", taskId: 19, state: "failed", steps: [step("task", "done", "Tâche 19 créée"), step("worktree", "failed", "Création du worktree depuis origin/main…", "fatal: a branch named 'x' already exists"), step("space", "pending", ""), step("agent", "pending", "")] },
    ],
  };
}

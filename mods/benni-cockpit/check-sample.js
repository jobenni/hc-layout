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
    tasksView: { checkStates: true },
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
        ...closed,
      ],
    },
    wsl: { state: "offline", error: "wsl n'est pas connectée", everRead: true, tasks: [task(3, "todo", { title: "Lire le mergeStatus ADO", machine: "wsl" })] },
    nas: { state: "invalid", error: "Unexpected token } in JSON at position 12", everRead: true, tasks: [task(1, "todo", { title: "Ancienne tâche" })] },
  };
}

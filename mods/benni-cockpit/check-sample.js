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
  const entry = (fields) => ({ machine: "", sessionId: "s", bindingSource: "startup", title: null, steps: null, report: null, reportAt: null, ask: null, askAt: null, readError: null, ...fields });
  const model = {
    t1: entry({ title: "Refonte du parseur de contrat", steps: steps(4, 6, checklist), ask: "Je garde l'ancien format en lecture pour les tâches v1, ou je migre tout au premier chargement ?", askAt: now - 3 * 60000, report: { lines: ["Parseur réécrit avec un lexer à part.", "Tests 4/9 verts."], truncated: false }, reportAt: now - 9 * 60000 }),
    t2: entry({ title: "Export CSV des tâches", steps: steps(2, 6, checklist) }),
    "wsl/t3": entry({ machine: "wsl", title: "Cockpit : section Disques", steps: steps(5, 6, checklist) }),
    t4: entry({ title: "Hook SessionStart", report: { lines: ["Hook installé et testé sur ~/.claude"], truncated: false }, reportAt: now - 2 * HOUR }),
    t5: entry({ sessionId: null }),
    t6: entry({ readError: "fichier de plus de 1 Mio" }),
    t7: entry({ title: "Migration tasks.json v2", steps: steps(3, 3, checklist.slice(0, 3)) }),
  };
  const hook = { "": { dirs: [{ path: "/Users/x/.claude/settings.json", installed: false }] } };
  return { agents, model, hook, offline: ["wsl"], expanded: ["t1", "t4", "t5"], hovered: "t7", ghost: "t9" };
}

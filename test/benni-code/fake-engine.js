// A stand-in for engine/server.js: same socket contract, made-up data covering every item kind and status.
//   node fake-engine.js <state folder>
// Beyond the contract: POST /rpc/fake.stream { id, text, everyMs } writes a message into a thread, piece by piece,
// and /rpc/fake.push { id } bumps a thread's title, to time the way to the screen.

import { createServer } from "node:http";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fakeWorld } from "./fake-world.js";

const HOLD_MS = 25000;
const GATHER_MS = 30;

export function fakeEngine(folder) {
  const epoch = randomUUID();
  const world = fakeWorld(Date.now());
  const revisions = new Map();
  const waiting = new Set();
  const revisionOf = (topic) => revisions.get(topic) ?? 1;
  const moved = (topic) => {
    revisions.set(topic, revisionOf(topic) + 1);
    for (const waiter of waiting) if (topic in waiter.topics) waiter.wake();
  };
  const threadMoved = (id) => { moved("shell"); moved(`thread:${id}`); };
  const threadOf = (id) => {
    const summary = world.shell.threads.find((thread) => thread.id === id);
    if (!summary) throw new Error("Ce thread n'existe plus.");
    return { summary, detail: world.details.get(id) ?? world.emptyDetail(summary) };
  };
  const touch = (id, item) => { item.rev = revisionOf(`thread:${id}`) + 1; threadMoved(id); };
  const append = (id, item) => {
    const { detail } = threadOf(id);
    const full = { id: randomUUID(), at: new Date().toISOString(), turn: "live", ...item };
    detail.items.push(full);
    detail.order.push(full.id);
    world.details.set(id, detail);
    touch(id, full);
    return full;
  };

  const read = (topic, since) => {
    if (topic === "shell") return world.shell;
    if (topic.startsWith("servers:")) return { servers: world.servers };
    if (topic === "machine") return world.machine;
    if (topic === "clones") return { clones: world.clones };
    if (topic === "schedule") return { tasks: [] };
    if (topic.startsWith("subagent:")) {
      const [thread, id] = topic.slice("subagent:".length).split("/");
      return { subagent: threadOf(thread).detail.subagents.find((one) => one.id === id), items: world.subagents[id] ?? [] };
    }
    if (!topic.startsWith("thread:")) throw new Error(`Sujet inconnu : ${topic}`);
    const { summary, detail } = threadOf(topic.slice(7));
    return { ...detail, summary, items: detail.items.filter((item) => item.rev > since || since === 0) };
  };

  /** As the real one: a topic it cannot read says why, and the others are answered. */
  const answerOf = (topic, since) => {
    try {
      if (world.unknownTopics.has(topic)) throw new Error(`Sujet inconnu : ${topic}`);
      return { value: read(topic, since) };
    } catch (error) {
      return { value: null, error: error.message };
    }
  };

  const sync = async ({ epoch: known, topics }, gone) => {
    const asked = known === epoch ? topics : Object.fromEntries(Object.keys(topics).map((topic) => [topic, 0]));
    const stale = () => Object.entries(asked).filter(([topic, rev]) => revisionOf(topic) !== rev);
    if (stale().length === 0) {
      await new Promise((resolve) => {
        const waiter = { topics: asked, wake: () => { setTimeout(done, GATHER_MS); } };
        const done = () => { waiting.delete(waiter); clearTimeout(hold); resolve(); };
        const hold = setTimeout(done, HOLD_MS);
        gone.addEventListener("abort", done);
        waiting.add(waiter);
      });
    }
    return { epoch, topics: Object.fromEntries(stale().map(([topic, since]) => [topic, { rev: revisionOf(topic), full: since === 0, ...answerOf(topic, since) }])) };
  };

  const stream = async (id, text, everyMs) => {
    const item = append(id, { kind: "assistant", markdown: "", streaming: true });
    for (const word of text.split(/(?<= )/)) {
      item.markdown += word;
      touch(id, item);
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
    item.streaming = false;
    touch(id, item);
  };

  const methods = {
    "engine.about": () => ({ pid: process.pid, epoch }),
    "thread.create": ({ project, text, runtimeMode = "default", interactionMode = "build", model = null, effort = null }) => {
      const base = world.shell.threads[0];
      const at = new Date().toISOString();
      const summary = { ...base, id: randomUUID(), project, title: text.slice(0, 60), status: { kind: "working", since: at }, runtimeMode, interactionMode, model, effort, unread: false, pinnedAt: null, parent: null, pullRequest: null, issues: [], watch: null, limit: null, group: null, queued: 0, runningSubagents: 0, createdAt: at, updatedAt: at };
      world.shell.threads.unshift(summary);
      append(summary.id, { kind: "user", text, attachments: [] });
      return { id: summary.id };
    },
    "thread.send": ({ id, text, attachments = [] }) => {
      const { summary, detail } = threadOf(id);
      if (summary.status.kind === "working") {
        detail.queue.push({ id: randomUUID(), text, attachments: attachments.map((path) => ({ name: path.split("/").pop(), path, kind: "file" })), at: new Date().toISOString() });
        summary.queued = detail.queue.length;
        threadMoved(id);
        return null;
      }
      append(id, { kind: "user", text, attachments: [] });
      stream(id, `Bien reçu : « ${text} ». Voici une réponse écrite mot à mot pour voir le défilement.`, 40);
      return null;
    },
    "thread.interrupt": ({ id }) => { threadOf(id).summary.status = { kind: "idle" }; threadMoved(id); return null; },
    "thread.respond": ({ id, request }) => { const { summary, detail } = threadOf(id); detail.requests = detail.requests.filter((one) => one.id !== request); if (detail.requests.length === 0) summary.status = { kind: "working", since: new Date().toISOString() }; threadMoved(id); return null; },
    "thread.configure": ({ id, ...change }) => { Object.assign(threadOf(id).summary, change); threadMoved(id); return null; },
    "thread.queue.drop": ({ id, message }) => { const { detail } = threadOf(id); detail.queue = detail.queue.filter((one) => one.id !== message); threadMoved(id); return null; },
    "thread.queue.steer": ({ id, message }) => { const { detail } = threadOf(id); const one = detail.queue.find((entry) => entry.id === message); detail.queue = detail.queue.filter((entry) => entry !== one); append(id, { kind: "user", text: one.text, attachments: [] }); return null; },
    "thread.mark": ({ id, title, pinned, settled, archived, snoozedUntil, read: seen }) => {
      const { summary } = threadOf(id);
      const now = new Date().toISOString();
      if (title !== undefined) summary.title = title;
      if (pinned !== undefined) summary.pinnedAt = pinned ? now : null;
      if (settled !== undefined) summary.settledAt = settled ? now : null;
      if (archived !== undefined) summary.archivedAt = archived ? now : null;
      if (snoozedUntil !== undefined) summary.snoozedUntil = snoozedUntil;
      if (seen !== undefined) summary.unread = !seen;
      threadMoved(id);
      return null;
    },
    "thread.fork": ({ id }) => { const { summary } = threadOf(id); const fork = { ...summary, id: randomUUID(), title: `${summary.title} (copie)`, parent: id, status: { kind: "idle" } }; world.shell.threads.unshift(fork); moved("shell"); return { id: fork.id }; },
    "thread.compact": () => null,
    "thread.clear": ({ id }) => { append(id, { kind: "notice", tone: "info", text: "Contexte vidé : Claude repart de zéro." }); return null; },
    "thread.move": ({ id, project }) => { const { summary } = threadOf(id); summary.movedFrom ??= summary.project; summary.project = project ?? summary.movedFrom; if (project === null) summary.movedFrom = null; threadMoved(id); return null; },
    "thread.background.output": ({ work }) => ({ text: `sortie de ${work}\nprêt sur le port 5173`, leftOut: 0 }),
    "thread.background.stop": ({ id, work }) => { const one = threadOf(id).detail.background.find((entry) => entry.id === work); Object.assign(one, { state: "stopped", endedAt: new Date().toISOString() }); threadMoved(id); return null; },
    "project.clone": ({ url, parent, name }) => { const clone = { id: randomUUID(), url, folder: `${parent}/${name}`, startedAt: new Date().toISOString(), state: { kind: "running", step: "receive", percent: 42 }, startedBy: null }; world.clones.push(clone); moved("clones"); return clone; },
    "project.stopClone": ({ id }) => { world.clones.splice(world.clones.findIndex((one) => one.id === id), 1); moved("clones"); return null; },
    "thread.queue.edit": ({ id, message, text }) => { const one = threadOf(id).detail.queue.find((entry) => entry.id === message); if (!one) throw new Error("Ce message n'est plus en attente"); one.text = text; threadMoved(id); return null; },
    "thread.regenerateTitle": ({ id }) => { const { summary } = threadOf(id); summary.title = "Titre proposé par Claude"; threadMoved(id); return { title: summary.title }; },
    "thread.watch": ({ id, on }) => { const { summary } = threadOf(id); const { number, title, url } = summary.pullRequest; summary.watch = on ? { project: summary.project, number, title, url, since: new Date().toISOString(), readAt: null, problem: null, news: null } : null; threadMoved(id); return summary.watch; },
    "thread.resumeAtReset": ({ id, on }) => { const { summary } = threadOf(id); summary.resumeAtReset = on === true; summary.limit.resumesAt = on ? summary.limit.resetsAt : null; threadMoved(id); return null; },
    "thread.resume": ({ id }) => { const { summary } = threadOf(id); summary.limit = null; summary.status = { kind: "working", since: new Date().toISOString() }; threadMoved(id); return null; },
    "thread.linkIssue": ({ id, number }) => { const issue = { project: threadOf(id).summary.project, number, title: `Issue ${number}`, url: `https://example.com/issues/${number}`, state: "open" }; threadOf(id).summary.issues.push(issue); threadMoved(id); return issue; },
    "thread.linkPullRequest": ({ id, number }) => { const pull = { project: threadOf(id).summary.project, number, title: `Pull request ${number}`, url: `https://example.com/pull/${number}`, state: "open", checks: "none" }; threadOf(id).summary.linkedPullRequests.push(pull); threadMoved(id); return pull; },
    "thread.unlinkPullRequest": ({ id, number }) => { const { summary } = threadOf(id); summary.linkedPullRequests = summary.linkedPullRequests.filter((pull) => pull.number !== number); threadMoved(id); return null; },
    "thread.unlinkIssue": ({ id, number }) => { const { summary } = threadOf(id); summary.issues = summary.issues.filter((issue) => issue.number !== number); threadMoved(id); return null; },
    "group.create": ({ name, threads }) => { const group = { id: randomUUID(), name, createdAt: new Date().toISOString() }; world.shell.groups.push(group); for (const id of threads) threadOf(id).summary.group = group.id; moved("shell"); return group; },
    "group.join": ({ id: group, threads }) => { for (const id of threads) threadOf(id).summary.group = group; moved("shell"); return null; },
    "group.leave": ({ threads }) => { for (const id of threads) threadOf(id).summary.group = null; moved("shell"); return null; },
    "group.rename": ({ id, name }) => { const group = world.shell.groups.find((one) => one.id === id); group.name = name; moved("shell"); return group; },
    "thread.delete": ({ id }) => { world.shell.threads.splice(world.shell.threads.findIndex((thread) => thread.id === id), 1); world.details.delete(id); moved("shell"); return null; },
    "thread.rewind": ({ id, message }) => { const { detail } = threadOf(id); const at = detail.order.indexOf(message); detail.order = detail.order.slice(0, at); detail.items = detail.items.slice(0, at); threadMoved(id); return null; },
    "thread.search": ({ query }) => ({ threads: world.shell.threads.filter((thread) => (world.details.get(thread.id)?.items ?? []).some((item) => JSON.stringify(item).toLowerCase().includes(query.toLowerCase()))) }),
    "forge.pull": () => world.pull,
    "forge.pulls": () => ({ pullRequests: [{ ...world.pull, labels: [] }], problems: [], waitingFor: [], hasMore: false, readAt: new Date().toISOString() }),
    "usage.thread": () => ({ reading: null, totals: { costUsd: 2.31, totalTokens: 1420000 }, models: [] }),
    "git.commits": () => ({ base: "origin/main", commits: [{ hash: "a1b2c3d4", subject: "Lire la fermeture dans le fuseau", author: "Essai", at: new Date().toISOString(), added: 12, removed: 4 }] }),
    "git.diff": () => ({ patch: "" }),
    "git.draftCommit": () => ({ message: "Lire l'heure de fermeture dans le fuseau du cabinet" }),
    "git.draftPullRequest": ({ base }) => ({ title: "Créneaux justes au changement d'heure", body: `## Pourquoi\n\nUne heure de trop.${base ? ` Vers ${base}.` : ""}` }),
    "project.commands": () => [],
    "project.repositories": ({ id }) => ({ repositories: id === "site" ? ["api", "web"].map((path) => ({ path, name: path, folder: `/Users/exemple/Code/site-vitrine/${path}`, branch: "main", repository: null, hasCommits: true })) : [] }),
    "project.offeredActions": ({ id }) => ({ actions: world.offered[id] ?? [] }),
    "project.approveAction": ({ id, action }) => { const project = world.shell.projects.find((one) => one.id === id); project.scripts.push({ ...action, id: randomUUID() }); world.offered[id] = []; moved("shell"); return project; },
    "files.find": ({ query }) => ({ entries: world.files.filter((path) => path.includes(query)).map((path) => ({ path, kind: "file", matched: [] })), truncated: false }),
    "files.search": ({ query }) => ({ matches: world.files.map((path, index) => ({ path, line: index + 3, text: `const ${query} = lire("${path}");`, ranges: [] })), truncated: false, regexError: null }),
    "machine.startTerminal": () => ({ address: "t99" }),
    "settings.change": (change) => { Object.assign(world.shell.settings, change); moved("shell"); return world.shell.settings; },
    "project.add": () => world.shell.projects[0],
    "git.status": () => world.git,
    "git.branches": () => world.branches,
    "git.switch": ({ branch, create }) => { if (create) world.branches.unshift({ name: branch, worktree: null, current: false, remote: false }); world.branches.forEach((one) => { one.current = one.name === branch; }); world.git.status.branch = branch; return null; }, "git.commit": () => null, "git.push": () => null,
    "git.createPullRequest": () => ({ url: "https://example.com/pr/1" }),
    "files.complete": ({ query }) => ({ entries: world.files.filter((path) => path.includes(query)).map((path) => ({ path, kind: "file", matched: [] })), truncated: false }),
    "machine.editors": () => ({ editors: [{ id: "zed", label: "Zed" }, { id: "finder", label: "Finder" }] }),
    "machine.open": () => null, "machine.startScript": () => null, "machine.stopServer": () => ({ stopped: true }),
    "fake.forgetTopic": ({ topic }) => { world.unknownTopics.add(topic); return null; },
    "fake.stream": ({ id, text, everyMs = 30 }) => { stream(id, text, everyMs); return null; },
    "fake.finish": ({ id }) => { const { summary } = threadOf(id); summary.status = { kind: "idle" }; summary.unread = true; threadMoved(id); return null; },
    "fake.push": ({ id, title }) => { threadOf(id).summary.title = title; threadMoved(id); return { at: Date.now() }; },
  };

  const server = createServer((incoming, outgoing) => {
    const chunks = [];
    const gone = new AbortController();
    outgoing.on("close", () => gone.abort());
    incoming.on("data", (chunk) => chunks.push(chunk));
    incoming.on("end", async () => {
      const answer = (value) => { outgoing.setHeader("content-type", "application/json"); outgoing.end(JSON.stringify(value)); };
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (incoming.url === "/sync") return answer(await sync(body, gone.signal));
        const method = methods[incoming.url.slice(5)];
        if (!method) throw new Error(`Méthode inconnue : ${incoming.url.slice(5)}`);
        answer({ ok: true, result: await method(body) });
      } catch (error) {
        answer({ ok: false, error: error.message });
      }
    });
  });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const socket = `${folder}/engine.sock`;
  rmSync(socket, { force: true });
  return new Promise((resolve) => server.listen(socket, () => { chmodSync(socket, 0o600); resolve({ socket, close: () => { server.closeAllConnections(); server.close(); } }); }));
}

if (process.argv[1]?.endsWith("fake-engine.js")) console.log((await fakeEngine(process.argv[2])).socket);

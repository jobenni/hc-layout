// The conversation: its header, its rows, the composer under them and the details card over them.
// Without a thread it is the new thread screen.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle, Scrollbar } from "gpui-base";
import { checking, exec, notify, run, setWindowTitle, window as appWindow } from "herdr";
import { areaWithKeyboard, confirmArea, focusArea, wasReachedByKey } from "../client-areas.js";
import { openNextWaiting } from "../client-commands.js";
import { ADDED, addToComposer, carriedThread, currentPlace, goTo, openNewThread, openThread, shownThread, takeAdditions, takeDraft, writeInComposer } from "../client-navigation.js";
import { threadTopic } from "../client-state.js";
import { button, emptyState, iconButton, notice, skeletonLine } from "../ui/controls.js";
import { baseName, dateTime, ticking, tokenCount, until } from "../ui/format.js";
import { icon, spinner } from "../ui/icons.js";
import { menuSurface, popover, surface } from "../ui/menu.js";
import { DETAILS_WIDTH, RADIUS, TEXT, TOPBAR_HEIGHT, tokens, zoomOf } from "../ui/tokens.js";
import { BackgroundWork, runningWork } from "./chat-background.js";
import { FindBar } from "./chat-find.js";
import { LinkTitles, forgeLinksIn } from "./chat-links.js";
import { NewThread, preparing } from "./chat-new.js";
import { PANEL, SIDEBAR, TERMINAL_DRAWER, isShownNode, layoutNode, openPage, openPanelView, toggleNode } from "./chat-panels.js";
import { TimelineRow } from "./chat-rows.js";
import { insetForCard, isAtEnd, rowAtTop, sameRow, timelineRows, turnBeside } from "./chat-timeline.js";
import { TOOL_VISIBILITIES, chooseToolVisibility, toolVisibility } from "./chat-tools.js";
import { Composer } from "./composer.js";
import { keepOnDisk, newDraftKey } from "./composer-drafts.js";
import { coldFor, quoted, threadCitation } from "./composer-model.js";
import { Queue, RequestPanel } from "./composer-requests.js";
import { Details } from "./details.js";
import { openFileInPanel } from "./files-request.js";
import { openCommitDialog, openPullRequestDialog } from "./git-dialogs.js";
import { clearBadge, stoppedByHand, watchThreads } from "./notifications.js";
import { forkThread, markThreads, openSideChat, titleField, undoLastAction } from "./sidebar-actions.js";
import { isSideChat } from "./sidebar-choices.js";
import { ThreadMenu } from "./sidebar-menu.js";
import { isRunning, statusMark } from "./sidebar-model.js";
import { projectTile } from "./sidebar-row.js";
import { chatWidth, preference } from "./settings-preferences.js";
import { watchPanel } from "./side-auto-open.js";
import { followLink } from "./side-links.js";
import { noteChatRoom } from "./toasts.js";
import { execHome } from "../client.js";

const TICK_MS = 1000;
const CARD_GAP = 12;
/** The narrowest column the card may stand beside. */
const CHAT_MIN_BESIDE = 640;
const DETAILS_OPEN_KEY = "details.open";
const TRAFFIC_LIGHTS_WIDTH = 82;
const WORKING_WORDS = { starting: "Préparation", working: "Au travail", compacting: "Compaction" };
const LIMIT_NEAR = 80;
/** The rail of past messages stands left of the column when it has this much room. */
const RAIL_ROOM = 34;
const RAIL_TICKS = 40;
/** Long enough for Herdr to lay a frame out: a scroll area moves after it. */
const LAID_OUT_MS = 40;
/** A passage was selected in a row, which cannot redraw this screen by itself. */
const SELECTED = "selected";
const NO_MARKS = [];
const NO_LINKS = [];
/** The links whose title is asked, from the end of the conversation. */
const LINKS_READ = 10;
/** The engine was checked against this version of Claude Code (docs/t3-copy-plan.md). */
const CLAUDE_CHECKED = [2, 1, 354];
/** Starting Claude to ask its version is slow: once the window has opened. */
const CLAUDE_LOOKED_FOR_MS = 8000;
const EDGE_WIDTH = 8;
/** « /side » and « /btw » with their question. */
const SIDE_QUESTION = /^\/(?:side|btw)\s+(\S[\s\S]*)$/;
const HAS_STARTED = new Set(["working", "waiting", "compacting", "failed"]);

/** Shared by the copies: { missing } or { version } once `claude --version` answered, and the logins asked who they are. */
const claude = { found: null, isDismissed: false, loginsAsked: new Set() };
const HEADER_BUTTONS = 250;
const OLDER_BUTTON_HEIGHT = 44;
const TOP_ROOM = 8;
/** Thread → the row its reader left at the top; a thread left at its end is not here. Shared by the copies. */
const leftAt = new Map();

/** Whether a version, as numbers, comes before another. */
const isOlder = (version, than) => { const at = than.findIndex((part, index) => version[index] !== part); return at >= 0 && version[at] < than[at]; };

export class ChatScreen {
  constructor(engine) {
    this.engine = engine;
    this.entries = new Map();
    this.heights = new Map();
    this.order = [];
    this.listed = [];
    this.following = true;
    this.size = { width: 0, height: 0 };
    this.detailsBeside = localStorage.getItem(DETAILS_OPEN_KEY) !== "no";
    this.detailsOver = false;
    this.menu = null;
    this.renaming = null;
    this.lastStatus = null;
    this.dialog = null;
    /** { text, at } of the passage selected in Claude's text. */
    this.selection = null;
    this.released = { x: 0, y: 0 };
    this.lastOffset = 0;
    /** The area is on its way to a row: where it stands says nothing of the reader. */
    this.isRevealing = false;
    /** The message the reader last jumped to. */
    this.turnShown = null;
    this.windowTitle = null;
    this.composer = new Composer(engine, {
      draftKey: () => shownThread() ?? newDraftKey(this.fresh.project?.id),
      folder: () => this.detail?.summary.folder ?? this.fresh.project?.folder ?? "",
      project: () => this.project()?.id ?? null,
      configDir: () => this.project()?.configDir ?? "",
      compare: (model, cx) => this.fresh.compare(model, cx),
      openCited: ({ kind, id, url }, cx) => (kind === "thread" ? openThread(id) : followLink(url, cx)),
      commands: () => this.detail?.commands ?? this.fresh.commands ?? [],
      ownCommands: () => this.ownCommands(),
      models: () => this.models(),
      choices: () => (this.detail ? this.detail.summary : this.fresh.current()),
      choose: (change, cx) => this.choose(change, cx),
      send: (message, cx) => this.send(message, cx),
      stop: (cx) => this.stop(cx),
      undo: (cx) => undoLastAction(this.engine, cx),
      steerFirst: (cx) => this.steerFirst(cx),
      editLast: (cx) => this.queue.editLast(this.detail?.queue ?? [], cx),
      pickOption: (number, cx) => this.requests.pickNumber(number, cx),
      sent: () => (this.detail?.items ?? []).filter((item) => item.kind === "user" && item.text !== "").map((item) => item.text),
      status: () => ({
        running: Boolean(this.detail) && isRunning(this.detail.summary.status), elsewhere: this.detail?.summary.status.kind === "elsewhere",
        context: this.detail?.context ?? null, isNew: currentPlace().kind !== "thread", hasQuestion: this.requests.request?.kind === "question", limit: this.limitNear(),
        suggestion: this.detail && !isRunning(this.detail.summary.status) ? this.detail.suggestion ?? null : null,
      }),
      width: () => Math.min(chatWidth(), this.size.width - 40 - this.detailsInset()),
    });
    this.fresh = new NewThread(engine, () => this.composer.takeMessage());
    this.requests = new RequestPanel(engine);
    this.queue = new Queue(engine);
    this.linked = new LinkTitles(engine);
    this.background = new BackgroundWork(engine);
    /** The field of the comment that goes with the passage selected, null when none is written. */
    this.comment = null;
    this.details = new Details(engine, {
      thread: () => this.detail,
      openDiff: layoutNode("diff") ? () => openPanelView("diff") : null,
      openDialog: (kind, cx) => this.openDialog(kind, cx),
      isWorking: () => Boolean(this.detail) && isRunning(this.detail.summary.status),
      showDialog: (open, cx) => open(this, cx),
      background: () => this.background,
    });
    this.find = new FindBar({ rows: () => this.listed, show: (key, cx) => this.showRow(key, cx), painted: (cx) => this.paintRows(cx) });
    /** What the rows may ask of the conversation (chat-rows.js). */
    this.actions = {
      canRestoreFiles: () => this.detail?.summary.worktree === true,
      rewind: (item, files, cx) => this.rewind(item, files, cx),
      forkAt: (item, cx) => forkThread(this.engine, cx, shownThread(), item.id),
      cite: (text) => addToComposer(quoted(text)),
      selected: (text) => { this.selection = text ? { text, at: null } : null; run(`benni-code.${SELECTED}`); },
      run: (code, cx) => this.runInTerminal(code, cx),
      openDiff: () => openPanelView("diff"),
      openInEditor: (path, cx) => this.details.openFile(path, cx),
      savePlan: (path, markdown, cx) => this.savePlan(path, markdown, cx),
      measured: (key, height) => { this.heights.set(key, height); },
    };
  }

  savePlan(path, text, cx) {
    this.engine.act(cx, "files.write", { folder: this.detail.summary.folder, path, text: `${text.trimEnd()}\n`, revision: null }, () => {
      notify({ title: "Plan enregistré", body: path, level: "success", timeout: 2500 });
      openFileInPanel({ path });
    });
  }

  /** Before leaving a thread: the row at the top, unless its end was being read. */
  keepReading() {
    if (this.place?.kind !== "thread" || this.order.length === 0) return;
    this.noteReading();
    const row = this.following ? null : rowAtTop(this.order, this.heights, this.scroll.offset().y, this.detail?.hasOlder ? OLDER_BUTTON_HEIGHT : TOP_ROOM);
    if (row === null) leftAt.delete(this.place.id);
    else leftAt.set(this.place.id, row);
  }

  /** Back where the reader was, once the rows are laid out. */
  resumeReading(cx) {
    const row = leftAt.get(shownThread());
    const lastSent = preference("openAtLastSent") ? turnBeside(this.listed, null, -1) : null;
    if (row && this.order.includes(row)) this.showRow(row, cx);
    else if (lastSent !== null) this.showRow(lastSent, cx);
    else this.landed(cx);
  }

  get detail() { return this.engine.thread(shownThread()); }
  /** The thread shown, while something can still be asked of it. */
  get liveSummary() { return this.isGone ? null : this.detail?.summary ?? null; }

  project() {
    return this.detail ? this.engine.shell?.projects.find((one) => one.id === this.detail.summary.project) ?? null : this.fresh.project;
  }

  account() {
    const configDir = this.project()?.configDir;
    return this.engine.shell?.accounts.find((one) => one.configDir === configDir) ?? null;
  }

  models() {
    const own = this.account()?.models ?? [];
    return own.length > 0 ? own : this.engine.shell?.models ?? [];
  }

  limitNear() {
    return (this.account()?.windows ?? []).filter((limit) => limit.usedPercent >= LIMIT_NEAR).sort((a, b) => b.usedPercent - a.usedPercent)[0] ?? null;
  }

  init(cx) {
    this.scroll = ScrollHandle.new();
    this.keyboard = cx.focus_handle();
    cx.timer.after(CLAUDE_LOOKED_FOR_MS, (cx) => cx.spawn((cx) => this.findClaude(cx)));
    this.fresh.init();
    this.composer.init(cx);
    this.details.init(cx);
    this.find.init(cx);
    this.place = currentPlace();
    this.topics = this.wantedTopics();
    this.engine.follow(cx, () => this.topics, (cx) => {
      watchThreads(this.engine);
      watchPanel(this.detail);
      // Hidden, this copy got no command: it notices the move at the next answer.
      if (this.place !== currentPlace()) return this.moved(cx);
      this.updated(cx);
      if (this.wantedTopics().join() !== this.topics.join()) this.refollow(cx);
    });
    cx.timer.every(TICK_MS, (cx) => {
      if (!this.detail) return;
      // Chosen in the settings, which this copy does not hear.
      if (this.order.length > 0 && toolVisibility() !== this.toolsListed) this.showTools(cx);
      if (appWindow()?.visible === false) return;
      this.background.refresh(this.detail, Date.now(), cx);
      if (isRunning(this.detail.summary.status) || runningWork(this.detail).length > 0) cx.notify();
    });
  }

  closed() {
    clearBadge();
    setWindowTitle(null);
  }

  // ── Commands ────────────────────────────────────────────────────────────────────────────────

  command(name, cx) {
    const [, place] = name.match(/^pick-model-(\d)$/) ?? [];
    if (place) return this.composer.pickModel(Number(place), cx);
    this.commands(cx)[name]?.();
  }

  /** Those about the conversation; client-commands.js has the window's. */
  commands(cx) {
    return {
      "toggle-details": () => this.toggleDetails(cx),
      stop: () => { if (this.detail) this.stop(cx); },
      find: () => { if (this.detail) this.find.open(cx); },
      model: () => this.composer.openMenu("model", cx),
      access: () => this.composer.openMenu("access", cx),
      "effort-up": () => this.composer.stepEffort(1, cx),
      "effort-down": () => this.composer.stepEffort(-1, cx),
      stash: () => this.composer.stash(cx),
      "steer-first": () => this.steerFirst(cx),
      workspace: () => { if (!this.detail) this.fresh.openMenu("place", cx); },
      branch: () => (this.detail ? this.showBranches(cx) : this.fresh.openMenu("branch", cx)),
      "previous-turn": () => this.jumpTurn(-1, cx),
      "next-turn": () => this.jumpTurn(1, cx),
      cite: () => this.citeSelection(cx),
      rename: () => { if (this.detail && areaWithKeyboard() !== "sidebar") this.startRename(cx); },
      "open-editor": () => this.details.openFavorite(cx),
      commit: () => this.openDialog("commit", cx),
      "pull-request": () => this.openDialog("pullRequest", cx),
      "close-menus": () => { this.composer.closeMenus(); this.fresh.menu = null; this.menu = null; this.toolsOpen = false; },
      "focus-composer": () => this.composer.focus(),
      "focus-conversation": () => { confirmArea("conversation"); cx.timer.after(30, () => this.keyboard.focus()); },
      [ADDED]: () => this.takeWaiting(cx),
      [SELECTED]: () => { if (this.selection && !this.selection.at) this.selection = { ...this.selection, at: this.released }; },
    };
  }

  /** Whether Claude Code is there, and its version: asked once for the window. */
  async findClaude(cx) {
    if (claude.found !== null || checking()) return;
    claude.found = {};
    const asked = await exec("claude", ["--version"]).catch(() => null);
    claude.found = asked?.code === 0 ? { version: asked.stdout.trim().split(" ")[0] } : { isMissing: true };
    cx.notify();
  }

  /** A login nobody knows the owner of may be signed out: asked once, which costs nothing. */
  checkLogin(cx) {
    const account = this.account();
    if (!account || account.email !== null || account.problem !== null || claude.loginsAsked.has(account.configDir)) return;
    claude.loginsAsked.add(account.configDir);
    cx.spawn(() => this.engine.rpc("account.refresh", { configDir: account.configDir }).catch(() => {}));
  }

  /** The /commands this app runs itself, before those of Claude. */
  ownCommands() {
    const { detail } = this;
    const change = (menu) => (cx) => this.composer.openMenu(menu, cx);
    return [
      { name: "model", description: "Changer de modèle ou d'effort", run: change("model") },
      { name: "usage-limits", description: "Voir ce qui reste des limites d'usage, sans lancer Claude", run: () => { openPage("usage"); run("benni-code.usage-limits"); } },
      { name: "permissions", description: "Changer ce que Claude peut faire sans demander", run: change("access") },
      ...(detail ? [
        { name: "fork", description: "Dupliquer la conversation dans un nouveau thread", run: (cx) => forkThread(this.engine, cx, detail.summary.id) },
        ...["side", "btw"].map((name) => ({ name, description: "Poser une question à côté, avec le même contexte, hors de la liste", run: (cx) => openSideChat(this.engine, cx, detail.summary.id) })),
        { name: "clear", description: "Vider le contexte : Claude oublie tout, la conversation reste affichée", run: (cx) => this.engine.act(cx, "thread.clear", { id: detail.summary.id }) },
        { name: "new", description: "Ouvrir un nouveau thread dans le même projet", run: () => openNewThread(detail.summary.project) },
        { name: "find", description: "Chercher dans ce thread", run: (cx) => this.find.open(cx) },
      ] : []),
    ];
  }

  takeWaiting(cx) {
    const draft = takeDraft();
    if (draft) this.composer.replaceWith(draft, cx);
    for (const addition of takeAdditions()) this.composer.add(addition, cx);
  }

  stop(cx) {
    stoppedByHand(shownThread());
    this.engine.act(cx, "thread.interrupt", { id: shownThread() });
  }

  steerFirst(cx) {
    const first = this.detail?.queue[0];
    if (first) this.engine.act(cx, "thread.queue.steer", { id: shownThread(), message: first.id });
  }

  showBranches(cx) {
    if (!this.detailsShown) this.toggleDetails(cx);
    this.details.openBranches(cx);
  }

  openDialog(kind, cx) {
    if (!this.detail) return;
    const { folder, title } = this.detail.summary;
    const options = { folder, onDone: (_result, cx) => this.details.readGit(cx), onClose: (cx) => { this.dialog = null; cx.notify(); } };
    this.dialog = kind === "commit" ? openCommitDialog(cx, this.engine, { ...options, message: title }) : openPullRequestDialog(cx, this.engine, options);
    cx.notify();
  }

  runInTerminal(command, cx) {
    this.engine.act(cx, "machine.startTerminal", { folder: this.detail.summary.folder, command }, ({ address }) => run("terminal.peek", { terminal: address }));
  }

  citeSelection(cx) {
    if (!this.selection) return;
    this.composer.add({ text: quoted(this.selection.text), attachments: [] }, cx);
    this.selection = null;
    cx.notify();
  }

  /** The passage goes to a copy of this conversation, so the answer does not land here. */
  askAside(cx) {
    const { text } = this.selection;
    this.selection = null;
    openSideChat(this.engine, cx, shownThread(), { draft: `${quoted(text)}\n\n` });
    cx.notify();
  }

  /** The passage with what the person says of it. */
  commentSelection(cx) {
    const { text } = this.selection;
    this.comment = InputState.new({ placeholder: "Ton commentaire" });
    this.comment.on("submit", (_event, cx) => {
      const words = this.comment.value().trim();
      Object.assign(this, { comment: null, selection: null });
      this.composer.add({ text: [quoted(text), words].filter(Boolean).join("\n\n"), attachments: [] }, cx);
      cx.notify();
    });
    cx.timer.after(30, () => this.comment?.focus());
    cx.notify();
  }

  /** A thread dragged from the sidebar and released here is cited. */
  dropped(event, cx) {
    const thread = carriedThread();
    const { local_position: at, bounds } = event;
    if (!thread || !at || at.x < 0 || at.y < 0 || (bounds && (at.x > bounds.width || at.y > bounds.height)) || thread.id === shownThread()) return;
    const login = this.engine.shell?.projects.find(({ id }) => id === thread.project)?.configDir ?? null;
    this.composer.add({ text: `${threadCitation(thread, login)} `, attachments: [] }, cx);
  }

  // ── The thread shown ────────────────────────────────────────────────────────────────────────

  wantedTopics() {
    const id = shownThread();
    return ["shell", ...(id ? [threadTopic(id), ...this.details.topics()] : [])];
  }

  /** Another thread: its draft, its rows from the bottom, and a poll that follows it. */
  moved(cx) {
    this.composer.keep();
    if (JSON.stringify(this.place) !== JSON.stringify(currentPlace())) this.keepReading();
    this.place = currentPlace();
    if (this.place.kind !== "thread") this.fresh.show(this.place, cx);
    this.clearRows();
    this.following = true;
    this.isRevealing = true;
    this.menu = null;
    this.renaming = null;
    this.lastStatus = null;
    this.selection = null;
    this.comment = null;
    this.turnShown = null;
    this.queue.editing = null;
    this.details.forget();
    this.background.forget();
    if (this.find.isOpen) this.find.close(cx);
    this.composer.loadDraft(cx);
    this.takeWaiting(cx);
    this.updated(cx);
    this.refollow(cx);
    confirmArea("composer");
    this.composer.focus();
  }

  /** A draft was thrown away in the sidebar. */
  sharedChanged(cx) {
    keepOnDisk();
    this.composer.followDraft(cx);
  }

  refollow(cx) {
    this.topics = this.wantedTopics();
    this.engine.refollow(cx);
  }

  /** After each answer of the engine, before the redraw. */
  updated(cx) {
    this.nameWindow();
    this.checkLogin(cx);
    if (currentPlace().kind !== "thread") {
      this.fresh.show(currentPlace(), cx);
      this.composer.followDraft(cx);
      return;
    }
    const { detail } = this;
    if (!detail) return;
    if (this.order.length === 0) cx.timer.after(LAID_OUT_MS * 3, (cx) => this.resumeReading(cx));
    this.noteReading();
    this.updateRows(detail, cx);
    this.requests.follow(detail.requests);
    const status = detail.summary.status.kind;
    if (HAS_STARTED.has(status)) preparing.delete(detail.summary.id);
    if (status !== this.lastStatus) {
      this.details.readGit(cx);
      this.details.readEditors(cx);
      this.details.readOffered(cx);
    }
    if (status !== "waiting" && detail.summary.unread && appWindow()?.active) this.engine.act(cx, "thread.mark", { id: detail.summary.id, read: true });
    this.lastStatus = status;
    if (this.following && !this.find.isOpen) this.toEnd();
  }

  /** Says whether the reader is still at the end. More text, or a panel above the composer, is not leaving it. */
  noteReading() {
    if (this.isRevealing) return;
    const position = { offset: this.scroll.offset().y, viewport: this.scroll.viewport_size().height, content: this.scroll.content_size().height };
    const wentUp = position.offset < this.lastOffset - 2;
    this.following = isAtEnd(position) || (this.following && !wentUp);
    this.lastOffset = position.offset;
  }

  /** The window's name, as the window switcher shows it. */
  nameWindow() {
    const summary = preference("titleShowsThread") ? this.detail?.summary : null;
    const mark = summary ? statusMark(summary) : null;
    const title = summary ? [summary.title, mark?.label].filter(Boolean).join(" · ") : null;
    if (title === this.windowTitle) return;
    this.windowTitle = title;
    setWindowTitle(title);
  }

  updateRows(detail, cx) {
    const items = detail.items;
    const tools = toolVisibility();
    if (items !== this.itemsListed || tools !== this.toolsListed) {
      this.itemsListed = items;
      this.toolsListed = tools;
      this.listed = timelineRows(items, { hasOlder: detail.hasOlder, tools });
      this.readLinks(cx);
      if (this.find.isOpen) this.find.search(cx);
    }
    this.paintRows(cx);
  }

  /** The pull requests and issues the answers link to, and their titles for the last ones. */
  readLinks(cx) {
    const projects = this.engine.shell?.projects ?? [];
    this.links = new Map(this.listed.flatMap(({ key, item }) => {
      const links = item?.kind === "assistant" && !item.streaming && item.markdown.includes("https://") ? forgeLinksIn(item.markdown, projects) : NO_LINKS;
      return links.length > 0 ? [[key, links]] : [];
    }));
    this.linked.want([...this.links.values()].flat().slice(-LINKS_READ), (cx) => { this.paintRows(cx); cx.notify(); }, cx);
  }

  /** Brings the rows' views in line with the items and the matches of the search. */
  paintRows(cx) {
    const rows = this.listed;
    const folder = this.detail?.summary.folder ?? "";
    const marks = this.find.marks();
    const kept = new Set(rows.map((row) => row.key));
    for (const [key, entry] of this.entries) {
      if (kept.has(key)) continue;
      entry.view.release();
      this.entries.delete(key);
    }
    for (const row of rows) {
      const entry = this.entries.get(row.key);
      const links = this.links.get(row.key)?.map((link) => ({ ...link, item: this.linked.get(link) })) ?? NO_LINKS;
      const props = { row, folder, marks: marks.get(row.key) ?? NO_MARKS, links, thread: this.actions };
      const painted = JSON.stringify([props.marks, links]);
      if (!entry) this.entries.set(row.key, { row, painted, view: cx.new(TimelineRow, props) });
      else if (!sameRow(entry.row, row) || entry.painted !== painted) { Object.assign(entry, { row, painted }); entry.view.set_props(props); }
    }
    this.order = rows.map((row) => row.key);
  }

  /** The rows again, once the person chose how much of the work to see. */
  showTools(cx) {
    this.updateRows(this.detail, cx);
    if (this.following) this.toEnd();
    cx.notify();
  }

  clearRows() {
    for (const { view } of this.entries.values()) view.release();
    this.entries.clear();
    this.heights.clear();
    this.order = [];
    this.listed = [];
    this.itemsListed = null;
  }

  /** The last child of the scroll area is an empty line at the very end. */
  toEnd() {
    this.scroll.scroll_to_item(this.order.length + 4);
  }

  /**
   * Brings a row to the top of the area. Herdr makes the smallest move: from the end, up, the row stops at the top.
   * Each move is asked, laid out, then drawn at the next frame.
   */
  showRow(key, cx) {
    const index = this.order.indexOf(key);
    if (index < 0) return;
    this.following = false;
    this.isRevealing = true;
    this.toEnd();
    cx.notify();
    cx.timer.after(LAID_OUT_MS, (cx) => {
      this.scroll.scroll_to_item(index + 1);
      cx.notify();
      cx.timer.after(LAID_OUT_MS, (cx) => this.landed(cx));
    });
  }

  /** The area stands where it was sent: from here, a move up is the reader's. */
  landed(cx) {
    this.isRevealing = false;
    this.lastOffset = this.scroll.offset().y;
    cx.notify();
  }

  jumpTurn(direction, cx) {
    const key = turnBeside(this.listed, this.turnShown, direction);
    if (key === null) return;
    this.turnShown = key;
    this.showRow(key, cx);
  }

  choose(change, cx) {
    if (this.detail) this.engine.act(cx, "thread.configure", { id: shownThread(), ...change });
    else {
      if ("model" in change) this.fresh.compared = [];
      Object.assign(this.fresh.choices, change);
      cx.notify();
    }
  }

  /** `then`: "next" goes to the thread that waits once this message is taken, "new" to an empty one. */
  send({ text, attachments, steer, then }, cx) {
    const key = this.composer.draftKey;
    const giveBack = (cx) => this.composer.restore({ text, attachments }, key, cx);
    if (!this.detail) return this.fresh.create({ text, attachments, inBackground: then !== null }, () => giveBack(cx), cx);
    const { id, project } = this.detail.summary;
    const question = attachments.length === 0 ? text.match(SIDE_QUESTION)?.[1] : null;
    if (question) return openSideChat(this.engine, cx, id, { question });
    this.following = true;
    this.toEnd();
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc("thread.send", { id, text, ...(steer ? { steer } : {}), ...(attachments.length ? { attachments } : {}) });
        if (then === "next") openNextWaiting(this.engine, cx);
        if (then === "new") openNewThread(project);
      } catch (error) {
        giveBack(cx);
        notify({ title: "Le message n'est pas parti", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  rewind(item, files, cx) {
    this.engine.act(cx, "thread.rewind", { id: shownThread(), message: item.id, files }, () => writeInComposer(item.text, item.attachments.map(({ path }) => path)));
  }

  /** Beside the column the card stays, as chosen; too narrow for that, it opens over it until a press elsewhere. */
  toggleDetails(cx) {
    if (this.detailsFit()) {
      this.detailsBeside = !this.detailsBeside;
      localStorage.setItem(DETAILS_OPEN_KEY, this.detailsBeside ? "yes" : "no");
    } else {
      this.detailsOver = !this.detailsOver;
    }
    cx.notify();
  }

  detailsFit() {
    return this.size.width >= CHAT_MIN_BESIDE + DETAILS_WIDTH + CARD_GAP * 3;
  }

  get detailsShown() {
    return this.detailsFit() ? this.detailsBeside : this.detailsOver;
  }

  startRename(cx) {
    const { summary } = this.detail;
    this.renaming = titleField(summary, (title, cx) => { this.renaming = null; if (title) this.engine.act(cx, "thread.mark", { id: summary.id, title }); }, cx);
    cx.notify();
  }

  // ── Drawing ─────────────────────────────────────────────────────────────────────────────────

  render() {
    const t = tokens();
    const place = currentPlace();
    const zoom = zoomOf();
    const body = place.kind === "thread" ? this.conversation(t) : this.newThread(t);
    noteChatRoom(this.size.width, this.detail && this.detailsShown ? DETAILS_WIDTH + CARD_GAP * 2 : 0);
    return v_flex().id("chat").relative().size_full().bg(t.background).text_color(t.foreground).text_size(TEXT.body)
      .on_size_change((size, cx) => { this.size = { width: size.width / zoom, height: size.height / zoom }; cx.notify(); })
      .child(this.header(t))
      .child(div().id("chat-body").relative().flex_1().min_h(0).w_full().flex().flex_col().on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_window_mouse_up("left", (event, cx) => { this.dropped(event, cx); if (event.local_position) this.released = { x: event.local_position.x / zoom, y: event.local_position.y / zoom }; })
        .child(body)
        .when(this.selection?.at != null, (el) => el.child(this.selectionBar(t)))
        .when(carriedThread() !== null && carriedThread().id !== shownThread(), (el) => el.child(this.dropHint(t))))
      .when(!isShownNode(SIDEBAR), (el) => el.child(this.sidebarEdge(t)))
      .when(this.dialog !== null, (el) => el.child(this.dialog.render(t)));
  }

  /** While a thread is dragged over from the list. */
  dropHint(t) {
    return h_flex().absolute().left(CARD_GAP).right(CARD_GAP).bottom(CARD_GAP).h(64).items_center().justify_center().gap(8).rounded(RADIUS.card).border_2().border_dashed().border_color(t.primary).bg(t.popover).text_color(t.info)
      .child(icon("message-square", 16)).child(div().min_w(0).truncate().child(`Dépose ici pour citer « ${carriedThread().title} »`));
  }

  /** The window's left edge brings the hidden list back. */
  sidebarEdge(t) {
    return div().id("sidebar-edge").absolute().left(0).top(TOPBAR_HEIGHT).bottom(0).w(EDGE_WIDTH).cursor_pointer().tooltip("Rouvrir la barre latérale").hover((s) => s.bg(t.primary)).on_click(() => toggleNode(SIDEBAR));
  }

  header(t) {
    const summary = this.liveSummary;
    const project = this.engine.shell?.projects.find((one) => one.id === summary?.project) ?? null;
    const parent = this.engine.shell?.threads.find((one) => one.id === summary?.parent) ?? null;
    const sidebarHidden = !isShownNode(SIDEBAR);
    const close = (cx) => { this.menu = null; cx.notify(); };
    const slash = () => div().flex_none().text_color(t.faint).child("/");
    const openMenu = (cx) => { this.menu = new ThreadMenu({ engine: this.engine, threads: [summary], rename: (cx) => this.startRename(cx), close }); cx.notify(); };
    /** What the project, the thread it comes from and the buttons take of the bar. */
    const taken = HEADER_BUTTONS + (project ? Math.min(220, 46 + project.name.length * 8) : 0) + (parent ? Math.min(180, parent.title.length * 8) + 20 : 0);
    const title = summary === null ? div().flex_1().font_medium().child(currentPlace().kind === "thread" ? "" : "Nouveau thread")
      : this.renaming ? div().flex_1().max_w(420).px(6).rounded(RADIUS.sm).border_1().border_color(t.primary).child(Input.new(this.renaming))
        : popover("title-menu", h_flex().id("thread-title").max_w(Math.max(70, this.size.width - taken)).gap(4).items_center().rounded(RADIUS.sm).cursor_pointer().tooltip(summary.title)
          .on_click((event, cx) => (event.click_count === 2 ? this.startRename(cx) : openMenu(cx)))
          .child(div().min_w(0).truncate().font_medium().child(summary.title)).child(icon("chevron-down", 14, t.muted)),
        this.menu?.render("title-menu-list", t) ?? null, close);
    return h_flex().h(TOPBAR_HEIGHT).w_full().flex_none().pl(sidebarHidden && appWindow()?.platform === "macos" && !appWindow()?.fullscreen ? TRAFFIC_LIGHTS_WIDTH : 16).pr(12).gap(8).items_center().text_size(TEXT.body).border_b_1().border_color(t.border)
      .when(sidebarHidden, (el) => el.child(iconButton("show-sidebar", "panel-left", "Afficher la barre latérale", t, () => toggleNode(SIDEBAR))))
      .child(h_flex().flex_1().min_w(0).gap(8).items_center()
        .when(project !== null, (el) => el.child(h_flex().id("header-project").flex_none().max_w(220).gap(6).items_center().text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip(`Nouveau thread dans ${project.name}`)
          .on_click(() => openNewThread(project.id)).child(projectTile(project.name, 15)).child(div().min_w(0).truncate().child(project.name))).child(slash()))
        .when(parent !== null, (el) => el.child(div().id("header-parent").flex_none().max_w(180).truncate().text_color(t.muted).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => openThread(parent.id)).child(parent.title)).child(slash()))
        .child(title))
      .child(h_flex().flex_none().gap(2).items_center()
        .when(summary !== null, (el) => el
          .child(iconButton("find-in-thread", "search", "Chercher dans ce thread (Cmd+F)", t, (cx) => (this.find.isOpen ? this.find.close(cx) : this.find.open(cx)), { on: this.find.isOpen }))
          .child(this.toolsMenu(t))
          .child(iconButton("toggle-details", "info", this.detailsShown ? "Masquer les détails" : "Afficher les détails", t, (cx) => this.toggleDetails(cx), { on: this.detailsShown })))
        .when(layoutNode(TERMINAL_DRAWER) !== null, (el) => el.child(iconButton("toggle-terminals", "panel-bottom", "Terminaux", t, () => toggleNode(TERMINAL_DRAWER), { on: isShownNode(TERMINAL_DRAWER) })))
        .when(layoutNode(PANEL) !== null, (el) => el.child(iconButton("toggle-panel", "panel-right", "Panneau", t, () => toggleNode(PANEL), { on: isShownNode(PANEL) }))));
  }

  toolsMenu(t) {
    const shown = toolVisibility();
    const close = (cx) => { this.toolsOpen = false; cx.notify(); };
    const trigger = iconButton("tools-shown", shown === "all" ? "hammer" : "eye-off", "Ce que la conversation montre du travail de Claude", t, (cx) => { this.toolsOpen = !this.toolsOpen; cx.notify(); }, { on: this.toolsOpen === true });
    const items = [{ title: "Montrer du travail de Claude" }, ...TOOL_VISIBILITIES.map(({ id, label, detail }) => ({ label, detail, checked: id === shown, run: (cx) => { chooseToolVisibility(id); this.showTools(cx); } }))];
    return popover("tools-menu", trigger, this.toolsOpen ? menuSurface("tools-list", t, items, close, { width: 320 }) : null, close, { corner: "top_right" });
  }

  newThread(t) {
    if (this.engine.shell && this.fresh.project === null && !this.fresh.isFree) return this.fresh.withoutProject(t);
    return v_flex().size_full().px(20).items_center().justify_center().gap(28)
      .when(this.engine.problem !== null, (el) => el.child(div().w_full().max_w(chatWidth()).child(notice("chat-problem", this.engine.problem, "warning", t))))
      .children(this.claudeNotices(t).map((one) => div().w_full().max_w(chatWidth()).child(one)))
      .child(this.fresh.headline(t))
      .child(v_flex().w_full().max_w(chatWidth()).gap(8).child(this.composer.render(t)).child(this.fresh.strip(t)));
  }

  /** The room kept at the right so the card beside the column never covers it. */
  detailsInset() {
    return this.detailsFit() && this.detailsBeside ? insetForCard(this.size.width, chatWidth() + 40, DETAILS_WIDTH + CARD_GAP * 2) : 0;
  }

  /** Deleted here or in another window: its last state stays in memory, but nothing can be asked of it. */
  get isGone() {
    const { shell } = this.engine;
    return Boolean(shell) && this.engine.topicProblem(threadTopic(shownThread())) !== null && !shell.threads.some(({ id }) => id === shownThread());
  }

  conversation(t) {
    const { detail } = this;
    if (this.isGone) {
      const project = this.engine.shell.projects.some(({ id }) => id === detail?.summary.project) ? detail.summary.project : null;
      return emptyState("thread-gone", "trash-2", "Ce thread n'existe plus", "Il a été supprimé. La transcription de Claude reste sur le disque.", t, { action: button("to-new", "Nouveau thread", "outline", t, () => openNewThread(project), { icon: "square-pen" }) });
    }
    const problem = this.engine.topicProblem(threadTopic(shownThread())) ?? this.engine.problem;
    if (!detail) {
      return problem
        ? emptyState("thread-problem", "circle-alert", "Ce thread ne s'ouvre pas", problem, t, { action: button("to-new", "Nouveau thread", "outline", t, () => openNewThread()) })
        : v_flex().size_full().items_center().gap(20).pt(40).when(this.engine.waitingFor() !== null, (el) => el.child(div().w_full().max_w(chatWidth()).px(20).child(notice("chat-waiting", this.engine.waitingFor() ?? "", "info", t)))).child(v_flex().w_full().max_w(chatWidth()).px(20).gap(16).children([260, 520, 480, 340].map((width) => skeletonLine(width, t, 12))));
    }
    const inset = this.detailsInset();
    const cardAt = this.detailsFit() && this.detailsBeside ? DETAILS_WIDTH + CARD_GAP * 2 : CARD_GAP;
    return v_flex().size_full()
      .child(v_flex().flex_1().min_h(0).w_full().relative().pr(inset)
        .child(this.timeline(detail, t))
        .when((this.size.width - inset - chatWidth()) / 2 >= RAIL_ROOM, (el) => el.child(this.rail(t)))
        .when(!this.following, (el) => el.child(this.jump(t))))
      .child(this.dock(detail, problem, t).pr(20 + inset))
      .when(this.detailsShown, (el) => el.child(div().absolute().top(CARD_GAP).right(CARD_GAP)
        .when(!this.detailsFit(), (card) => card.on_mouse_down_out((_event, cx) => { if (!this.details.isBusy) { this.detailsOver = false; cx.notify(); } }))
        .child(this.details.render(t, Math.max(200, this.size.height - TOPBAR_HEIGHT - CARD_GAP * 2)))))
      .when(this.find.isOpen, (el) => el.child(div().absolute().top(CARD_GAP).right(cardAt).child(this.find.render(t))));
  }

  timeline(detail, t) {
    const working = isRunning(detail.summary.status) && WORKING_WORDS[detail.summary.status.kind];
    const inset = this.detailsInset();
    const wide = (child) => div().w_full().flex_none().flex().justify_center().px(20).child(div().w_full().max_w(chatWidth()).px(4).child(child));
    const hasKeyboard = areaWithKeyboard() === "conversation";
    return div().id("conversation").flex_1().min_h(0).w_full().relative()
      .when(hasKeyboard, (el) => el.track_focus(this.keyboard).on_key_down((event, cx) => this.keyPressed(event, cx)))
      .child(v_flex().id("timeline").absolute().inset_0().overflow_y_scroll().track_scroll(this.scroll)
        .on_scroll_wheel((event, cx) => this.scrolled(event, cx))
        .child(detail.hasOlder ? wide(h_flex().justify_center().py(8).child(button("older", "Afficher les messages précédents", "ghost", t, (cx) => { this.following = false; this.engine.act(cx, "thread.older", { id: detail.summary.id }); }, { icon: "chevron-up" }))) : div().h(8).flex_none())
        .children(this.order.map((key) => this.entries.get(key).view))
        .child(preparing.has(detail.summary.id) ? wide(this.preparation(detail.summary, t)) : working ? wide(h_flex().h(32).gap(8).items_center().text_color(t.muted).child(div().loop("opacity", { from: 1, to: 0.45, period: 1500 }).child(`${working} depuis ${ticking(Date.now() - Date.parse(detail.summary.status.since))}`))) : div().h(1).flex_none())
        .child(runningWork(detail).length > 0 ? wide(this.background.render(detail, Date.now(), t)) : div().h(1).flex_none())
        .child(detail.queue.length > 0 ? wide(this.queue.render(detail.summary.id, detail.queue, detail.summary.watch?.news ?? null, t)) : div().h(1).flex_none())
        .child(div().h(20).w_full().flex_none()))
      .child(div().absolute().top(0).bottom(0).left(0).right(-inset).child(Scrollbar.vertical("timeline").absolute().inset_0()))
      .when(hasKeyboard && wasReachedByKey(), (el) => el.child(div().absolute().top(0).bottom(0).left(0).right(-inset).border_1().border_color(t.primary)));
  }

  /** With the keyboard on the conversation, the arrows go from one message sent to the next. */
  keyPressed({ key }, cx) {
    const act = { up: () => this.jumpTurn(-1, cx), down: () => this.jumpTurn(1, cx), home: () => { if (this.order[0]) this.showRow(this.order[0], cx); }, end: () => { this.following = true; this.toEnd(); cx.notify(); }, escape: () => focusArea("composer"), enter: () => focusArea("composer") }[key];
    if (!act) return;
    cx.stop_propagation();
    act();
  }

  /** What is being made ready before Claude reads the first message. */
  preparation({ id, worktree, folder, status }, t) {
    const making = { worktree: "Création du worktree", "pull-request": "Récupération de la branche de la pull request" }[preparing.get(id)];
    const steps = [
      { label: making, state: worktree ? "done" : "running", detail: worktree ? baseName(folder) : null },
      { label: "Démarrage de Claude", state: worktree ? "running" : "pending", detail: null },
    ];
    const looks = { done: () => icon("check", 14, t.success), running: () => spinner(14, t.info), pending: () => icon("circle", 14, t.faint) };
    return v_flex().id("preparation").w_full().my(6).p(14).gap(8).rounded(RADIUS.card).border_1().border_color(t.border).bg(t.card).text_size(TEXT.row)
      .child(h_flex().gap(8).text_color(t.muted).child(div().flex_1().child("Préparation du thread")).when(Boolean(status.since), (el) => el.child(ticking(Date.now() - Date.parse(status.since ?? 0)))))
      .children(steps.map(({ label, state, detail }) => h_flex().gap(8).items_center().text_color(state === "pending" ? t.faint : t.foreground).child(looks[state]()).child(label).when(detail !== null, (el) => el.child(div().min_w(0).truncate().text_color(t.muted).child(detail)))));
  }

  /** One mark per message sent: a click goes there. */
  rail(t) {
    const turns = this.listed.filter((row) => row.kind === "item" && row.item.kind === "user").slice(-RAIL_TICKS);
    if (turns.length < 2) return div();
    return v_flex().absolute().left(8).top(0).bottom(0).justify_center()
      .child(v_flex().id("turn-rail").py(6).children(turns.map(({ key, item }) => h_flex().id(`turn-${key}`).w(24).h(Math.min(12, Math.max(6, 320 / turns.length))).items_center().cursor_pointer().tooltip(item.text.slice(0, 240) || "Fichiers joints")
        .on_click((_event, cx) => { cx.stop_propagation(); this.turnShown = key; this.showRow(key, cx); })
        .child(div().h(2).rounded_full().w(key === this.turnShown ? 18 : 12).bg(key === this.turnShown ? t.foreground : t.borderStrong)))));
  }

  /** The wheel moved: once laid out, says whether the reader is still at the end. */
  scrolled(event, cx) {
    this.selection = null;
    if (event.delta.y > 0 && this.following && this.scroll.content_size().height > this.scroll.viewport_size().height) { this.following = false; cx.notify(); }
    cx.timer.after(80, (cx) => {
      const before = this.following;
      this.noteReading();
      if (before === this.following) return;
      if (this.following) this.turnShown = null;
      cx.notify();
    });
  }

  jump(t) {
    return h_flex().absolute().bottom(10).left(0).right(this.detailsInset()).justify_center()
      .child(h_flex().h(30).p(2).gap(2).items_center().rounded_full().border_1().border_color(t.borderStrong).bg(t.popover).shadow_md()
        .child(iconButton("previous-turn", "chevron-up", "Message précédent", t, (cx) => this.jumpTurn(-1, cx), { size: 24 }))
        .child(iconButton("next-turn", "chevron-down", "Message suivant", t, (cx) => this.jumpTurn(1, cx), { size: 24 }))
        .child(h_flex().id("jump-to-end").h(24).px(9).gap(6).items_center().rounded_full().text_size(TEXT.note).font_medium().cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_event, cx) => { this.following = true; this.turnShown = null; this.toEnd(); cx.notify(); })
          .child(icon("arrow-down", 13)).child("Aller en bas")));
  }

  selectionBar(t) {
    const { text, at } = this.selection;
    const act = (id, label, glyph, press) => button(id, label, "ghost", t, press, { icon: glyph, height: 24 });
    const bar = surface("selection-actions", t).when(this.comment !== null, (el) => el.w(320).child(h_flex().h(30).px(8).gap(8).items_center().child(icon("message-square", 14, t.muted)).child(div().flex_1().min_w(0).child(Input.new(this.comment))))).when(this.comment === null, (el) => el.flex_row().gap(2)
      .child(act("cite-selection", "Citer", "reply", (cx) => this.citeSelection(cx)))
      .child(act("comment-selection", "Commenter", "message-square", (cx) => this.commentSelection(cx)))
      .child(act("ask-aside", "Demander à côté", "git-fork", (cx) => this.askAside(cx)))
      .child(act("copy-selection", "Copier", "copy", (cx) => { cx.write_to_clipboard(text); this.selection = null; cx.notify(); })));
    return div().absolute().left(at.x).top(at.y + 8).size(1).child(popover("selection-popover", div().size(1), bar, (_cx) => { this.selection = null; this.comment = null; }, { gap: 0 }));
  }

  /** Why Claude could not answer here: it is not installed, not signed in, or older than what this app was checked with. */
  claudeNotices(t) {
    const { found } = claude;
    if (found?.isMissing) return [notice("claude-missing", "Claude Code est introuvable sur ce Mac : aucun thread ne peut démarrer. Installe-le, puis rouvre l'app.", "error", t, { action: button("claude-install", "Comment l'installer", "outline", t, (cx) => cx.open_url("https://code.claude.com/docs/en/setup"), { height: 24 }) })];
    const account = this.account();
    const again = (cx) => this.engine.act(cx, "account.refresh", { configDir: account.configDir });
    const signIn = (cx) => this.engine.act(cx, "machine.startTerminal", { folder: execHome(), command: `CLAUDE_CONFIG_DIR='${account.configDir}' claude auth login` }, ({ address }) => run("terminal.peek", { terminal: address }));
    const signedOut = account && account.email === null && account.problem !== null
      ? [notice("claude-signed-out", `Le compte « ${account.name} » ne répond pas : ${account.problem}`, "warning", t, { action: h_flex().flex_none().gap(6).child(button("claude-sign-in", "Se connecter", "outline", t, signIn, { height: 24 })).child(button("claude-check", "Vérifier", "ghost", t, again, { height: 24 })) })] : [];
    const isOld = Boolean(found?.version) && isOlder(found.version.split(".").map(Number), CLAUDE_CHECKED) && !claude.isDismissed;
    const old = isOld ? [notice("claude-old", `Claude Code ${found.version} est plus ancien que ${CLAUDE_CHECKED.join(".")}, la version avec laquelle cette app a été vérifiée.`, "info", t, { action: button("claude-old-seen", "Compris", "outline", t, (cx) => { claude.isDismissed = true; cx.notify(); }, { height: 24 }) })] : [];
    return [...signedOut, ...old];
  }

  /** Its folder was not trusted: what was written waits in the queue, and nothing starts until the question is answered otherwise. */
  notLaunched({ summary, queue, requests, items }, t) {
    const refusal = items.findLast(({ kind, text }) => kind === "user" || (kind === "notice" && text.startsWith("Pas de confiance pour")));
    if (refusal?.kind !== "notice" || requests.length > 0 || !queue[0]?.undelivered || isRunning(summary.status)) return [];
    return [notice("not-launched", "Claude n'a pas été lancé dans ce dossier. Ton message attend dans la file.", "warning", t, { action: button("ask-trust-again", "Revoir la question", "outline", t, (cx) => this.steerFirst(cx), { height: 24 }) })];
  }

  /** Under the message: where this thread works. */
  placeStrip({ worktree, folder, branch }, t) {
    return h_flex().id("composer-place").px(8).gap(12).items_center().text_size(TEXT.note).text_color(t.muted)
      .child(h_flex().gap(6).items_center().child(icon(worktree ? "folder-git-2" : "folder", 13)).child(worktree ? `Worktree ${baseName(folder)}` : "Checkout du projet"))
      .when(Boolean(branch), (el) => el.child(h_flex().id("composer-branch").min_w(0).gap(6).items_center().cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Changer de branche").on_click((_event, cx) => this.showBranches(cx)).child(icon("git-branch", 13)).child(div().min_w(0).truncate().child(branch))));
  }

  /** The next message would pay for the whole context again: compacting first costs less. */
  coldChip(detail, t) {
    const { summary, context, items } = detail;
    if (summary.status.kind !== "idle" || summary.archivedAt) return [];
    const elapsed = coldFor({ context, lastAt: items.at(-1)?.at, now: Date.now() });
    if (elapsed === null) return [];
    return [h_flex().justify_end().child(h_flex().id("cold-cache").h(24).px(8).gap(6).items_center().rounded(RADIUS.md).text_size(TEXT.note).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(`Dernier échange il y a plus d'une heure : le cache a expiré, et le prochain message fera relire ${tokenCount(context.usedTokens)} jetons au plein tarif`)
      .on_click((_event, cx) => this.engine.act(cx, "thread.compact", { id: summary.id }))
      .child(icon("minimize-2", 13)).child(`Compacter avant de continuer (${tokenCount(context.usedTokens)})`))];
  }

  /** A side chat says whose it is, and can bring its answer back. */
  sideNotice(detail, t) {
    const { id, parent: parentId } = detail.summary;
    const parent = this.engine.shell?.threads.find((one) => one.id === parentId);
    if (!isSideChat(id) || !parent) return [];
    const answer = detail.items.findLast((item) => item.kind === "assistant" && !item.streaming);
    const bringBack = () => { openThread(parent.id); addToComposer(quoted(answer.markdown)); };
    return [notice("side-chat", `À côté de « ${parent.title} ». Cette discussion n'est pas dans la liste : tu la retrouves dans les détails de ce thread.`, "info", t, { action: h_flex().flex_none().gap(6)
      .when(Boolean(answer), (el) => el.child(button("side-bring-back", "Y rapporter la réponse", "outline", t, bringBack, { height: 24 })))
      .child(button("side-parent", "Y revenir", "ghost", t, () => openThread(parent.id), { height: 24 })) })];
  }

  dock(detail, problem, t) {
    const { status } = detail.summary;
    const line = (child) => div().w_full().max_w(chatWidth()).child(child);
    return v_flex().w_full().flex_none().pl(20).pb(16).gap(8).items_center()
      .when(problem !== null, (el) => el.child(line(notice("chat-problem", problem, "warning", t))))
      .when(status.kind === "elsewhere", (el) => el.child(line(notice("elsewhere", "Cette session tourne dans un autre programme. Tu la vois en direct, mais tu lui réponds là-bas.", "info", t,
        { action: status.terminal ? button("show-terminal", "Voir le terminal", "outline", t, () => run("terminal.peek", { terminal: status.terminal }), { height: 24 }) : null }))))
      .children(this.claudeNotices(t).map(line))
      .children(this.sideNotice(detail, t).map(line))
      .children(this.waitingChildren(detail).map((child) => line(this.childNotice(child, t))))
      .when(detail.summary.limit !== null, (el) => el.child(line(this.limitNotice(detail.summary, t))))
      .children(this.restingState(detail.summary, t).map(line))
      .when(this.requests.request !== null && detail.requests.length > 0, (el) => el.child(this.requests.render(detail.summary.id, detail.subagents, t)))
      .children(this.notLaunched(detail, t).map(line))
      .children(this.coldChip(detail, t).map(line))
      .child(this.composer.render(t))
      .when(preference("composerPlaceShown"), (el) => el.child(line(this.placeStrip(detail.summary, t))));
  }

  /** The copies of this thread that wait for the person. */
  waitingChildren(detail) {
    return (this.engine.shell?.threads ?? []).filter((thread) => thread.parent === detail.summary.id && thread.status.kind === "waiting" && !thread.archivedAt);
  }

  childNotice(child, t) {
    return notice(`child-${child.id}`, `« ${child.title} » t'attend : ${statusMark(child).label.toLowerCase()}.`, "warning", t, { action: button(`open-child-${child.id}`, "Ouvrir", "outline", t, () => openThread(child.id), { height: 24 }) });
  }

  /** A usage limit stopped the turn: when it ends, and what happens then. */
  limitNotice({ id, limit, resumeAtReset, snoozedUntil }, t) {
    const now = Date.now();
    const act = (method, params) => (cx) => this.engine.act(cx, method, { id, ...params });
    const when = limit.resetsAt ? ` Elle se remet à zéro ${dateTime(limit.resetsAt, now)}, dans ${until(limit.resetsAt, now)}.` : "";
    const next = limit.resumesAt ? " Claude reprendra tout seul à ce moment-là." : "";
    const actions = h_flex().flex_none().gap(6)
      .child(button("limit-resume", "Reprendre maintenant", "outline", t, act("thread.resume"), { height: 24 }))
      .when(limit.resetsAt !== null, (el) => el.child(button("limit-auto", resumeAtReset ? "Ne plus reprendre tout seul" : "Reprendre automatiquement", "outline", t, act("thread.resumeAtReset", { on: !resumeAtReset }), { height: 24 })))
      .when(limit.resetsAt !== null && snoozedUntil === null, (el) => el.child(button("limit-snooze", "En veille d'ici là", "ghost", t, act("thread.mark", { snoozedUntil: limit.resetsAt }), { height: 24 })));
    return notice("limit", v_flex().gap(8).child(div().whitespace_normal().child(`Limite${limit.window ? ` « ${limit.window} »` : ""} atteinte.${when}${next}`)).child(actions), "warning", t);
  }

  /** Snoozed, settled or archived: said above the composer, with the way back. */
  restingState(summary, t) {
    const now = Date.now();
    const back = (id, text, label, change) => [notice(id, text, "info", t, { action: button(`${id}-back`, label, "outline", t, (cx) => markThreads(this.engine, cx, [summary], change), { height: 24 }) })];
    if (summary.archivedAt) return back("archived", "Ce thread est archivé : il ne prend plus de message.", "Désarchiver", { archived: false });
    if (summary.snoozedUntil) return back("snoozed", until(summary.snoozedUntil, now) === "sans date" ? "En veille, sans date de réveil." : `En veille jusqu'au ${dateTime(summary.snoozedUntil, now)}.`, "Réveiller", { snoozedUntil: null });
    if (summary.settledAt) return back("settled", "Ce thread est classé. Un message le remet dans les récents.", "Remettre dans les récents", { settled: false });
    return [];
  }
}

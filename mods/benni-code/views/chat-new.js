// The new thread screen: the project, where to work (its checkout or a worktree), the branch, then the message.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { notify, pickFolder } from "herdr";
import { goTo, openNewThread, openThread } from "../client-navigation.js";
import { button, emptyState, notice } from "../ui/controls.js";
import { baseName } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, popover } from "../ui/menu.js";
import { RADIUS, TEXT } from "../ui/tokens.js";
import { branchForModel } from "./composer-model.js";
import { pickableProjects } from "./sidebar-choices.js";
import { projectTile } from "./sidebar-row.js";

const BRANCHES_MAX = 60;
const PULLS_MAX = 50;
const WORKTREES_MAX = 20;
/** Threads whose folder is still being made, and what for: "worktree" or "pull-request". Read by the conversation. */
export const preparing = new Map();

/** A new thread that belongs to no project: the engine gives it a folder of its own. */
export const openFreeThread = ({ text = "", attachments = [] } = {}) => goTo({ kind: "new", project: null, free: true, draft: text, attachments });

/** The worktree used last by a thread of that project, or null. */
export function lastWorktree(threads, project) {
  return threads.filter((thread) => thread.project === project && thread.worktree && !thread.archivedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.folder ?? null;
}

export class NewThread {
  /** `carry()` empties the composer and gives its message: it follows the person to another project. */
  constructor(engine, carry) {
    this.engine = engine;
    this.carry = carry;
    this.project = null;
    /** The next thread belongs to no project. */
    this.isFree = false;
    /** "checkout", "worktree", "pull-request" or "folder", a worktree that is already there; null: the usual one. */
    this.workspace = null;
    /** That worktree: { folder, branch }. */
    this.kept = null;
    /** The models that get the message, each in its own thread, when there are several. */
    this.compared = [];
    /** The repositories a folder holds side by side (ProjectRepository), and the paths left out of the next worktree. */
    this.repositories = [];
    this.leftOut = new Set();
    this.base = null;
    this.branches = [];
    /** The pull request to work on, when the place is "pull-request": { number, title }. */
    this.pull = null;
    /** The open ones of the project, null while they are read. */
    this.pulls = null;
    this.menu = null;
    this.choices = {};
    this.creating = false;
  }

  init() {
    this.filter = InputState.new({ placeholder: "Filtrer" });
    this.filter.on("change", (_event, cx) => cx.notify());
    this.branchName = InputState.new({ placeholder: "Nom de la branche (facultatif)" });
  }

  /** Called when this screen shows, and after each answer of the engine: what the place asks for counts once. */
  show(place, cx) {
    if (!this.engine.shell) return;
    this.isFree = place.free === true;
    if (this.isFree) Object.assign(this, { project: null, branches: [], commands: [], compared: [], workspace: null, kept: null });
    else this.showProject(place.project ?? null, cx);
    if (place === this.placeShown) return;
    this.placeShown = place;
    if (place.pull) Object.assign(this, { workspace: "pull-request", pull: place.pull, kept: null });
    else if (place.folder) this.workIn({ folder: place.folder, branch: baseName(place.folder) }, cx);
    else if (place.workspace) this.workAt(place.workspace, cx);
  }

  /** `project` is the one asked for, else the last used. */
  showProject(project, cx) {
    const visible = pickableProjects(this.engine.shell.projects);
    const next = visible.find((one) => one.id === project) ?? visible.find((one) => one.id === localStorage.getItem("new.project")) ?? visible[0] ?? null;
    if (next?.id === this.project?.id) return;
    if (this.project !== null) this.leavePull();
    this.project = next;
    this.compared = [];
    this.leaveKept();
    this.base = null;
    this.branches = [];
    this.commands = [];
    this.repositories = [];
    this.leftOut.clear();
    if (!next) return;
    localStorage.setItem("new.project", next.id);
    cx.spawn(async (cx) => {
      const [branches, commands, repositories] = await Promise.allSettled([this.engine.rpc("git.branches", { folder: next.folder }), this.engine.rpc("project.commands", { id: next.id }), this.engine.rpc("project.repositories", { id: next.id })]);
      if (this.project?.id !== next.id) return;
      this.branches = branches.value ?? [];
      this.commands = commands.value ?? [];
      this.repositories = (repositories.value?.repositories ?? []).filter(({ path }) => path !== "");
      this.base = this.branches.find((one) => one.current)?.name ?? null;
      cx.notify();
    });
  }

  get settings() { return this.engine.shell?.settings; }
  get place() { return this.workspace ?? this.project?.defaults.newThreadIn ?? this.settings?.newThreadIn ?? "checkout"; }

  current() {
    const { settings } = this;
    const own = this.project?.defaults;
    return {
      model: this.choices.model ?? own?.model ?? settings?.defaultModel ?? this.engine.shell?.models[0]?.id ?? null,
      effort: this.choices.effort ?? own?.effort ?? settings?.defaultEffort ?? null,
      runtimeMode: this.choices.runtimeMode ?? own?.runtimeMode ?? settings?.defaultRuntimeMode ?? "default",
      interactionMode: this.choices.interactionMode ?? own?.interactionMode ?? "build",
      compared: this.compared,
    };
  }

  /** Adds a model to those that get the message, or takes it out. The first one is the model chosen so far. */
  compare(model, cx) {
    if (this.branches.length === 0) return notify({ title: "Il faut un dépôt git", body: "Chaque modèle travaille dans son propre worktree.", level: "info", timeout: 3000 });
    const chosen = this.compared.length > 0 ? this.compared : [this.current().model].filter(Boolean);
    const next = chosen.includes(model) ? chosen.filter((one) => one !== model) : [...chosen, model];
    this.compared = next.length > 1 ? next : [];
    if (next.length === 1) [this.choices.model] = next;
    cx.notify();
  }

  /** The worktrees of this project that are already there, the current checkout left out. */
  get worktrees() {
    return this.branches.filter(({ worktree, current }) => worktree && !current).slice(0, WORKTREES_MAX).map(({ name, worktree }) => ({ folder: worktree, branch: name }));
  }

  workIn(worktree, cx) {
    Object.assign(this, { workspace: "folder", kept: worktree });
    cx.notify();
  }

  leaveKept() {
    if (this.workspace === "folder") Object.assign(this, { workspace: null, kept: null });
  }

  /** `inBackground`: the thread starts and this screen stays, ready for the next one. */
  create({ text, attachments, inBackground = false }, onFailure, cx) {
    if (this.repositories.length > 0 && this.takenRepositories.length === 0 && (this.place === "worktree" || this.compared.length > 1)) {
      notify({ title: "Choisis au moins un dépôt", level: "info", timeout: 2500 });
      return onFailure();
    }
    if ((!this.project && !this.isFree) || this.creating || (this.place === "pull-request" && this.pull === null)) return onFailure();
    this.creating = true;
    const { model } = this.current();
    const branch = this.branchName.value().trim();
    const inWorktree = (name) => ({ in: "worktree", ...(this.leftOut.size > 0 ? { repositories: this.takenRepositories.map(({ path }) => path) } : {}), ...(name ? { branch: name } : {}), ...(this.base ? { base: this.base } : {}) });
    const workspace = { "pull-request": () => ({ in: "pull-request", number: this.pull.number }), folder: () => ({ in: "folder", folder: this.kept.folder }), worktree: () => inWorktree(branch), checkout: () => ({ in: "checkout" }) }[this.place]();
    const asked = this.isFree ? [{ model }] : this.compared.length > 1 ? this.compared.map((one) => ({ model: one, workspace: inWorktree(branchForModel(branch || text, one)) })) : [{ model, workspace }];
    cx.spawn(async (cx) => {
      const started = await Promise.allSettled(asked.map((one) => this.start({ text, attachments, ...one })));
      const ids = started.flatMap((one) => one.value ?? []);
      const problems = started.flatMap(({ reason }) => (reason ? [reason.message] : []));
      if (problems.length > 0) {
        this.problem = this.place === "pull-request" ? problems[0] : null;
        notify({ title: ids.length === 0 ? "Le thread n'a pas démarré" : `${problems.length} thread${problems.length > 1 ? "s n'ont" : " n'a"} pas démarré`, body: [...new Set(problems)].join("\n"), level: "error" });
      }
      this.creating = false;
      if (ids.length === 0) onFailure();
      else await this.started(ids, { text, inBackground });
      cx.notify();
    });
  }

  /** Without a `workspace`, in a folder of its own that belongs to no project. */
  async start({ text, attachments, model, workspace = null }) {
    const { effort, runtimeMode, interactionMode } = this.current();
    const efforts = this.modelOf(model)?.efforts ?? [];
    const own = efforts.length === 0 || efforts.includes(effort) ? effort : efforts.at(-1);
    const { id } = await this.engine.rpc("thread.create", { ...(workspace ? { project: this.project.id, workspace } : {}), text, attachments, ...(model ? { model } : {}), ...(own ? { effort: own } : {}), runtimeMode, interactionMode });
    if (["worktree", "pull-request"].includes(workspace?.in)) preparing.set(id, workspace.in);
    return id;
  }

  modelOf(id) {
    const { shell } = this.engine;
    const own = shell?.accounts.find(({ configDir }) => configDir === this.project?.configDir)?.models ?? [];
    return [...own, ...(shell?.models ?? [])].find((one) => one.id === id) ?? null;
  }

  async started(ids, { text, inBackground }) {
    const title = text.split("\n")[0];
    this.branchName.set_value("");
    this.leavePull();
    this.leaveKept();
    this.compared = [];
    if (ids.length > 1) await this.engine.rpc("group.create", { name: title.slice(0, 60) || "Comparaison", threads: ids }).catch(() => {});
    if (inBackground) notify({ title: ids.length > 1 ? `${ids.length} threads lancés` : "Thread lancé", body: title, level: "success", timeout: 2500, action: { name: `benni-code.open-thread-${ids[0]}` } });
    else openThread(ids[0]);
  }

  /** Back to the usual place: a pull request is chosen for one thread. */
  leavePull() {
    this.problem = null;
    if (this.workspace === "pull-request") Object.assign(this, { workspace: null, pull: null });
  }

  readPulls(cx) {
    const { id } = this.project;
    this.pulls = null;
    this.engine.act(cx, "forge.pulls", { projects: [id], state: "open", limit: PULLS_MAX }, ({ pullRequests }) => { if (this.project?.id === id) this.pulls = pullRequests; });
  }

  switchBranch(name, cx) {
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc("git.switch", { folder: this.project.folder, branch: name });
        this.base = name;
      } catch (error) {
        notify({ title: "Changement de branche refusé", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  moveTo(project) {
    const { text, attachments } = this.carry();
    openNewThread(project, { draft: text, attachments });
  }

  openMenu(id, cx) {
    this.menu = this.menu === id ? null : id;
    if (this.menu === "branch" || this.menu === "pull") this.filter.focus();
    if (this.menu === "pull") this.readPulls(cx);
    cx.notify();
  }

  addProject(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Ajouter" });
      if (folder) this.engine.act(cx, "project.add", { folder }, (project) => this.moveTo(project.id));
    });
  }

  withoutProject(t) {
    return emptyState("no-project", "folder-plus", "Aucun projet pour l'instant", "Choisis le dossier d'un dépôt : Claude y travaillera, et ses threads apparaîtront à gauche.", t,
      { action: h_flex().gap(8).child(button("add-first-project", "Ajouter un projet…", "primary", t, (cx) => this.addProject(cx), { icon: "folder-plus" })).child(button("without-project", "Commencer sans projet", "outline", t, () => openFreeThread(this.carry()))) });
  }

  headline(t) {
    const close = (cx) => { this.menu = null; cx.notify(); };
    const projects = pickableProjects(this.engine.shell?.projects ?? []);
    const name = h_flex().id("new-project").gap(8).px(8).items_center().rounded(RADIUS.lg).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => { this.menu = "project"; cx.notify(); })
      .when(this.project !== null, (el) => el.child(projectTile(this.project.name, 24)))
      .child(this.project?.name ?? (this.isFree ? "un dossier à part" : "un projet")).child(icon("chevron-down", 18, t.muted));
    const items = [
      ...projects.map((one) => ({ label: one.name, detail: one.folder, icon: "folder", checked: one.id === this.project?.id, run: () => this.moveTo(one.id) })),
      "separator",
      { label: "Ajouter un projet…", icon: "folder-plus", run: (cx) => this.addProject(cx) },
      { label: "Sans projet", detail: "Dans un dossier provisoire à part", icon: "message-square-plus", run: () => openFreeThread(this.carry()) },
    ];
    return h_flex().w_full().justify_center().items_center().gap(4).text_size(TEXT.title).font_medium().text_color(t.foreground)
      .child("On travaille sur quoi dans")
      .child(popover("new-project-menu", name, this.menu === "project" ? menuSurface("new-project-list", t, items, close, { width: 320 }) : null, close));
  }

  /** The strip under the composer: place, branch. */
  strip(t) {
    if (this.isFree) return h_flex().w_full().px(8).h(26).gap(6).items_center().text_size(TEXT.note).text_color(t.muted).child(icon("folder", 14)).child("Sans projet : Claude travaille dans un dossier neuf. Tu pourras en faire un projet ensuite.");
    if (!this.project) return div();
    if (this.place === "pull-request") return this.pullStrip(t);
    const worktree = this.place === "worktree";
    const { kept } = this;
    const [glyph, text] = kept ? ["folder-git-2", `Dans ${baseName(kept.folder)}`] : this.compared.length > 1 ? ["folder-git-2", "Un worktree par modèle"] : worktree ? ["folder-git-2", "Nouveau worktree"] : ["folder", "Checkout du projet"];
    const isNamed = worktree && this.compared.length === 0;
    return h_flex().w_full().px(8).gap(4).items_center().text_size(TEXT.note).text_color(t.muted)
      .child(this.pill("place", glyph, text, [
        { label: "Checkout du projet", detail: "Travaille directement dans le dossier", icon: "folder", checked: this.place === "checkout", run: (cx) => this.workAt("checkout", cx) },
        { label: "Nouveau worktree", detail: "Un dossier et une branche à part", icon: "folder-git-2", checked: worktree, run: (cx) => this.workAt("worktree", cx) },
        this.fromPull,
        ...(this.worktrees.length > 0 ? [{ title: "Reprendre un worktree" }, ...this.worktrees.map((one) => ({ label: one.branch, detail: one.folder, icon: "folder-git-2", checked: kept?.folder === one.folder, run: (cx) => this.workIn(one, cx) }))] : []),
      ], t))
      .when(this.branches.length > 0 && kept === null, (el) => el.child(this.branchPill(worktree || this.compared.length > 1, t)))
      .when(this.repositories.length > 0 && (worktree || this.compared.length > 1), (el) => el.child(this.repositoriesPill(t)))
      .when(isNamed, (el) => el.child(h_flex().h(26).w(230).px(8).gap(6).items_center().rounded(RADIUS.md).border_1().border_color(t.border).child(icon("git-branch", 13)).child(div().flex_1().min_w(0).text_color(t.foreground).child(Input.new(this.branchName)))));
  }

  /** Those the next worktree gets, each on the same branch. */
  get takenRepositories() { return this.repositories.filter(({ path, hasCommits }) => hasCommits && !this.leftOut.has(path)); }

  repositoriesPill(t) {
    const [taken, all] = [this.takenRepositories.length, this.repositories.length];
    const flip = (path) => (cx) => { if (!this.leftOut.delete(path)) this.leftOut.add(path); cx.notify(); };
    return this.pill("repositories", "folder-git-2", taken === all ? `${all} dépôts` : `${taken} dépôt${taken > 1 ? "s" : ""} sur ${all}`, [
      { title: "Dépôts du worktree" },
      ...this.repositories.map(({ path, name, branch, hasCommits }) => ({ label: name, detail: hasCommits ? [path, branch].filter(Boolean).join(" · ") : "Sans commit : il ne peut pas être copié", icon: "folder-git-2", disabled: !hasCommits, checked: hasCommits && !this.leftOut.has(path), staysOpen: true, run: flip(path) })),
    ], t);
  }

  workAt(place, cx) {
    Object.assign(this, { workspace: place, kept: null });
    cx.notify();
  }

  get fromPull() {
    return { label: "Une pull request", detail: "Un worktree sur sa branche", icon: "git-pull-request", checked: this.place === "pull-request", run: (cx) => { this.workAt("pull-request", cx); this.openMenu("pull", cx); } };
  }

  pullStrip(t) {
    const query = this.filter.value().trim().toLowerCase();
    const found = (this.pulls ?? []).filter((one) => `#${one.number} ${one.title} ${one.headBranch}`.toLowerCase().includes(query));
    const items = this.pulls === null ? [{ label: "Lecture des pull requests…", disabled: true, run: () => {} }]
      : found.length === 0 ? [{ label: "Aucune pull request ouverte ne correspond", disabled: true, run: () => {} }]
        : found.map((one) => ({ label: one.title, detail: `#${one.number} · ${one.headBranch}`, icon: "git-pull-request", checked: one.number === this.pull?.number, run: (cx) => { this.pull = { number: one.number, title: one.title }; this.problem = null; cx.notify(); } }));
    const places = ["checkout", "worktree"].map((id) => ({ label: id === "checkout" ? "Checkout du projet" : "Nouveau worktree", icon: id === "checkout" ? "folder" : "folder-git-2", run: (cx) => { this.leavePull(); this.workspace = id; cx.notify(); } }));
    return v_flex().w_full().gap(8)
      .child(h_flex().w_full().px(8).gap(4).items_center().text_size(TEXT.note).text_color(t.muted)
        .child(this.pill("place", "git-pull-request", "Une pull request", [...places, this.fromPull], t))
        .child(this.pill("pull", "git-branch", this.pull ? `#${this.pull.number} ${this.pull.title}` : "Choisir…", items, t, this.filterField(t))))
      .when(Boolean(this.problem), (el) => el.child(notice("pull-checkout-problem", this.problem ?? "", "error", t)));
  }

  filterField(t) {
    return h_flex().h(32).px(10).gap(8).items_center().child(icon("search", 14, t.muted)).child(div().flex_1().child(Input.new(this.filter)));
  }

  branchPill(worktree, t) {
    const query = this.filter.value().toLowerCase();
    const found = this.branches.filter((one) => one.name.toLowerCase().includes(query)).slice(0, BRANCHES_MAX);
    const items = found.map((one) => ({ label: one.name, icon: "git-branch", checked: one.name === this.base, detail: one.worktree && !one.current ? `Déjà dans ${baseName(one.worktree)}` : null, disabled: !worktree && Boolean(one.worktree) && !one.current,
      run: (cx) => { if (worktree) { this.base = one.name; cx.notify(); } else this.switchBranch(one.name, cx); } }));
    return this.pill("branch", "git-branch", worktree ? `Depuis ${this.base ?? "HEAD"}` : this.base ?? "HEAD", items, t, this.filterField(t));
  }

  pill(id, glyph, text, items, t, head = null) {
    const open = this.menu === id;
    const close = (cx) => { this.menu = null; cx.notify(); };
    const trigger = h_flex().id(`new-${id}`).h(26).max_w(280).px(8).gap(6).items_center().rounded(RADIUS.md).cursor_pointer().when(open, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => this.openMenu(id, cx))
      .child(icon(glyph, 14)).child(div().min_w(0).truncate().child(text)).child(icon("chevron-down", 12));
    const list = open ? menuSurface(`new-${id}-list`, t, items, close, { width: 300, tallest: 320 }) : null;
    return popover(`new-${id}-menu`, trigger, list && head ? v_flex().rounded(RADIUS.xl).bg(t.popover).child(head).child(list) : list, close);
  }
}

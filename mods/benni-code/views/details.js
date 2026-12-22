// The details card, top right over the conversation: where the thread works, its branch, and what it uses.
// Blocks show, hide and move from the card's menu (settings.details); one without data takes no room.

import { div } from "gpui-kit";
import { v_flex, InputState, ScrollHandle, Scrollbar } from "gpui-base";
import { randomUUID } from "crypto";
import { notify } from "herdr";
import { setTyping } from "../client-commands.js";
import { section } from "../ui/controls.js";
import { menuSurface, pointerMenu } from "../ui/menu.js";
import { DETAILS_WIDTH, RADIUS, zoomOf } from "../ui/tokens.js";
import { BranchPicker } from "./details-branches.js";
import { DETAILS_BLOCKS, PULL, SESSION, blockOrder, detailSections, isShown, movedBlock, placedBlock, wantsDense } from "./details-model.js";
import { DETAILS_RENDERERS } from "./details-blocks.js";
import { confirmMerge } from "./pull-requests-dialogs.js";

const GIT_REFRESH_MS = 20000;
const MEASURE_MS = 600;
const DRAG_FROM_PX = 6;
const EDITOR_KEY = "editor";

export class Details {
  /**
   * `host`: thread() → the ThreadDetail shown, openDiff(cx) or null, openDialog("commit" | "pullRequest", cx),
   * isWorking() → Claude is at work in that folder, showDialog(open(holder, cx), cx) → over the window, background() → the BackgroundWork of the conversation.
   */
  constructor(engine, host) {
    this.engine = engine;
    this.host = host;
    this.editors = null;
    /** { project, actions } the repository offers and the person has not approved. */
    this.offered = null;
    /** The offered action whose command is being read. */
    this.reviewing = null;
    this.expanded = new Set();
    this.dense = false;
    this.tallest = 0;
    this.forget();
  }

  /** Another thread: nothing read of the last one counts any more. */
  forget() {
    this.git = null;
    /** For a folder that holds several repositories: { path, status } of each. */
    this.repositories = [];
    /** { number, detail } of the pull request, once its line was opened. */
    this.pull = null;
    /** What usage.thread says of this thread, null until its session block was open. */
    this.usage = null;
    this.menu = null;
    /** { name, command } fields while an action of the project is being added. */
    this.scriptForm = null;
    this.branches = null;
    /** { id, from, moved, over: { id, side } | null } while a block is dragged. */
    this.drag = null;
    this.expanded.delete(PULL);
  }

  init(cx) {
    this.scroll = ScrollHandle.new();
    cx.timer.every(GIT_REFRESH_MS, (cx) => this.readGit(cx));
    cx.timer.every(MEASURE_MS, (cx) => this.measure(cx));
  }

  /** Something of the card is open above it: a press there is not one outside the card. */
  get isBusy() {
    return this.menu !== null || this.branches !== null || this.scriptForm !== null || this.reviewing !== null || this.expanded.has("editors") || this.drag !== null;
  }

  measure(cx) {
    if (this.tallest === 0) return;
    const content = this.scroll.content_size().height;
    const dense = content > 0 && wantsDense({ dense: this.dense, content, tallest: this.tallest });
    if (dense === this.dense || content === 0) return;
    this.dense = dense;
    cx.notify();
  }

  /** The extra topics this card reads: the servers of the folder and the machine, once their block shows. */
  topics() {
    const summary = this.host.thread()?.summary;
    const visible = this.engine.shell?.settings.details.visible ?? {};
    const shows = (id) => isShown(DETAILS_BLOCKS.find((block) => block.id === id), visible);
    return [summary && shows("servers") ? `servers:${summary.folder}` : null, shows("machineLoad") ? "machine" : null, shows("automations") ? "schedule" : null].filter(Boolean);
  }

  /** Reads the branch again: on a thread change, at a turn's end, and now and then. */
  readGit(cx) {
    const folder = this.host.thread()?.summary.folder;
    if (!folder) return;
    cx.spawn(async (cx) => {
      try {
        const paths = this.host.thread().summary.repositories ?? [];
        const [git, repositories] = await Promise.all([
          this.engine.rpc("git.status", { folder }),
          Promise.all(paths.map((path) => this.engine.rpc("git.status", { folder: `${folder}/${path}` }).then(({ status }) => ({ path, status }), () => ({ path, status: null })))),
        ]);
        if (this.host.thread()?.summary.folder !== folder) return;
        if (JSON.stringify(repositories) !== JSON.stringify(this.repositories)) { this.repositories = repositories; cx.notify(); }
        if (JSON.stringify(git) === JSON.stringify(this.git?.answer) && this.git?.folder === folder) return;
        this.git = { folder, answer: git };
        if (this.expanded.has(PULL)) this.readPull(cx);
        if (this.expanded.has(SESSION) && this.usage === null) this.readUsage(cx);
      } catch {
        this.git = { folder, answer: null };
      }
      cx.notify();
    });
  }

  readEditors(cx) {
    if (this.editors !== null) return;
    this.editors = [];
    cx.spawn(async (cx) => {
      try {
        this.editors = (await this.engine.rpc("machine.editors")).editors;
        cx.notify();
      } catch {
        this.editors = [];
      }
    });
  }

  /** The actions the repository offers in its own file: read once per project, run only once approved. */
  readOffered(cx) {
    const project = this.host.thread()?.summary.project;
    if (!project || this.offered?.project === project) return;
    this.offered = { project, actions: [] };
    cx.spawn(async (cx) => {
      const { actions } = await this.engine.rpc("project.offeredActions", { id: project }).catch(() => ({ actions: [] }));
      if (this.offered.project !== project) return;
      this.offered.actions = actions.filter(({ approved }) => !approved);
      cx.notify();
    });
  }

  approve(action, cx) {
    const { project } = this.offered;
    this.engine.act(cx, "project.approveAction", { id: project, action }, () => {
      if (this.offered.project === project) this.offered.actions = this.offered.actions.filter((one) => one !== action);
      this.reviewing = null;
    });
  }

  get favoriteEditor() {
    const editors = this.editors ?? [];
    return editors.find((one) => one.id === localStorage.getItem(EDITOR_KEY)) ?? editors[0] ?? null;
  }

  openIn(editor, cx) {
    localStorage.setItem(EDITOR_KEY, editor.id);
    this.engine.act(cx, "machine.open", { folder: this.host.thread().summary.folder, editor: editor.id });
  }

  /** A file in the favourite editor; the Finder shows it when there is no other. */
  openFile(path, cx) {
    const editor = this.favoriteEditor;
    if (editor) this.engine.act(cx, "machine.open", { folder: this.host.thread().summary.folder, editor: editor.id, file: path });
  }

  openScriptForm(cx) {
    const field = (placeholder) => { const input = InputState.new({ placeholder }); input.on("focus", () => setTyping(true)); input.on("blur", () => setTyping(false)); input.on("change", (_event, cx) => cx.notify()); input.on("submit", (_event, cx) => this.addScript(cx)); return input; };
    this.scriptForm = { name: field("Lancer le serveur"), command: field("npm run dev") };
    cx.timer.after(30, () => this.scriptForm?.name.focus());
    cx.notify();
  }

  addScript(cx) {
    const [name, command] = [this.scriptForm.name.value().trim(), this.scriptForm.command.value().trim()];
    if (!name || !command) return;
    const project = this.engine.shell.projects.find(({ id }) => id === this.host.thread().summary.project);
    this.scriptForm = null;
    this.engine.act(cx, "project.change", { id: project.id, scripts: [...project.scripts, { id: randomUUID(), name, command, icon: "play" }] });
    cx.notify();
  }

  /** Asks before merging, as the pull request's own page does. */
  merge(cx) {
    const { detail } = this.pull;
    const { project } = this.host.thread().summary;
    this.host.showDialog((holder, cx) => confirmMerge(holder, cx, { pull: detail, automatic: false, merge: async (choice) => {
      await this.engine.rpc("forge.pull.act", { project, number: detail.number, action: "merge", ...choice, expectedHead: detail.headSha });
      notify({ title: `#${detail.number} fusionnée`, level: "success", timeout: 2500 });
      this.readGit(cx);
      this.readPull(cx);
    } }), cx);
  }

  openFavorite(cx) {
    if (this.host.thread() && this.favoriteEditor) this.openIn(this.favoriteEditor, cx);
  }

  openBranches(cx) {
    const close = (cx) => { this.branches = null; cx.notify(); };
    this.branches = new BranchPicker(this.engine, { folder: this.host.thread().summary.folder, isWorking: this.host.isWorking, onSwitched: (cx) => this.readGit(cx), close });
    this.branches.open(cx);
    cx.notify();
  }

  get pullRequest() {
    return this.git?.answer?.pullRequest ?? this.host.thread()?.summary.pullRequest ?? null;
  }

  togglePull(cx) {
    this.flip(PULL, cx);
    if (this.expanded.has(PULL)) this.readPull(cx);
  }

  readPull(cx) {
    const { number } = this.pullRequest ?? {};
    const project = this.host.thread()?.summary.project;
    if (!number) return;
    cx.spawn(async (cx) => {
      try {
        const detail = await this.engine.rpc("forge.pull", { project, number });
        if (this.pullRequest?.number === number) this.pull = { number, detail };
      } catch (error) {
        this.pull = { number, detail: null, problem: error.message };
      }
      cx.notify();
    });
  }

  push(cx) {
    this.isPushing = true;
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc("git.push", { folder: this.host.thread().summary.folder });
        notify({ title: "Branche poussée", level: "success", timeout: 2500 });
      } catch (error) {
        notify({ title: "Git a refusé", body: error.message, level: "error" });
      }
      this.isPushing = false;
      this.readGit(cx);
      cx.notify();
    });
    cx.notify();
  }

  flip(key, cx) {
    if (!this.expanded.delete(key)) this.expanded.add(key);
    if (key === SESSION && this.expanded.has(SESSION)) this.readUsage(cx);
    cx.notify();
  }

  readUsage(cx) {
    const { id } = this.host.thread().summary;
    this.engine.act(cx, "usage.thread", { id }, (usage) => { if (this.host.thread()?.summary.id === id) this.usage = usage; });
  }

  changeSettings(cx, details) {
    this.engine.act(cx, "settings.change", { details });
  }

  menuItems(details) {
    return [
      { title: "Afficher dans la carte" },
      ...blockOrder(details.order).map((id) => {
        const block = DETAILS_BLOCKS.find((one) => one.id === id);
        const shown = isShown(block, details.visible);
        return { label: block.label, icon: block.icon, checked: shown, staysOpen: true, run: (cx) => this.changeSettings(cx, { ...details, visible: { ...details.visible, [id]: !shown } }) };
      }),
      "separator",
      { label: "Remettre l'ordre et les blocs d'origine", icon: "rotate-ccw", run: (cx) => this.changeSettings(cx, { visible: {}, order: [] }) },
    ];
  }

  blockMenuItems(details, id) {
    const block = DETAILS_BLOCKS.find((one) => one.id === id);
    const move = (by) => { const order = movedBlock(details, id, by); return { disabled: order === null, run: (cx) => this.changeSettings(cx, { ...details, order }) }; };
    return [
      { title: block.label },
      { label: "Monter", icon: "arrow-up", ...move(-1) },
      { label: "Descendre", icon: "arrow-down", ...move(1) },
      { label: "Masquer", icon: "eye-off", run: (cx) => this.changeSettings(cx, { ...details, visible: { ...details.visible, [id]: false } }) },
      "separator",
      { label: "Choisir les blocs…", icon: "sliders-horizontal", staysOpen: true, run: (cx) => { this.menu = { ...this.menu, block: null }; cx.notify(); } },
    ];
  }

  // ── Dragging a block ────────────────────────────────────────────────────────────────────────

  pointerMoved(event, cx) {
    const { drag } = this;
    if (!drag) return;
    if (event.pressed_button !== "left") { this.drag = null; return cx.notify(); }
    drag.from ??= event.position;
    if (drag.moved || Math.abs(event.position.y - drag.from.y) < DRAG_FROM_PX) return;
    drag.moved = true;
    cx.notify();
  }

  draggedOver(id, event, cx) {
    const over = id === this.drag.id ? null : { id, side: event.local_position.y < event.bounds.height / 2 ? "above" : "below" };
    if (JSON.stringify(over) === JSON.stringify(this.drag.over)) return;
    this.drag.over = over;
    cx.notify();
  }

  drop(details, cx) {
    const { drag } = this;
    if (!drag) return;
    this.drag = null;
    if (drag.moved && drag.over) this.changeSettings(cx, { ...details, order: placedBlock(details, drag.id, drag.over.id, drag.over.side) });
    if (drag.moved) cx.notify();
  }

  block(id, content, t) {
    const { drag } = this;
    const over = drag?.over?.id === id ? drag.over.side : null;
    return div().id(`block-${id}`).relative().w_full().when(drag?.moved === true && drag.id === id, (el) => el.opacity(0.45))
      .on_mouse_down("left", () => { this.drag = { id, from: null, moved: false, over: null }; })
      .on_mouse_down("right", (_event, cx) => { cx.stop_propagation(); this.openMenu(id, cx); })
      .when(drag?.moved === true, (el) => el.on_mouse_move((event, cx) => this.draggedOver(id, event, cx)))
      .child(content)
      .when(over !== null, (el) => el.child(div().absolute().left(8).right(8).h(2).rounded_full().bg(t.primary).when(over === "above", (line) => line.top(0)).when(over === "below", (line) => line.bottom(0))));
  }

  /** `tallest`: the room under the header. */
  render(colors, tallest) {
    const t = this.dense ? { ...colors, dense: true } : colors;
    this.tallest = tallest;
    const detail = this.host.thread();
    const { shell } = this.engine;
    if (!detail || !shell) return div();
    const { details } = shell.settings;
    const context = { card: this, detail, shell, t, git: this.git?.folder === detail.summary.folder ? this.git.answer : null, now: Date.now() };
    const drawn = new Map();
    const contentOf = (id) => {
      if (!drawn.has(id)) drawn.set(id, DETAILS_RENDERERS[id](context));
      return drawn.get(id);
    };
    const sections = detailSections(details, (id) => contentOf(id) !== null);
    const close = (cx) => { this.menu = null; cx.notify(); };
    const body = v_flex().w_full().children(sections.map(({ group, blocks }, index) => {
      const grouped = group !== null;
      const holder = grouped ? section(`section-${blocks[0]}`, null, t, { rule: index > 0 }) : v_flex().w_full().when(index > 0, (el) => el.border_t_1().border_color(t.borderSoft));
      return holder.children(blocks.map((id) => this.block(id, contentOf(id), t)));
    }));
    const zoom = zoomOf();
    return div().id("details-card").relative().w(DETAILS_WIDTH).flex_none()
      .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_mouse_move((event) => { this.pointer = { x: event.local_position.x / zoom, y: event.local_position.y / zoom }; })
      .on_window_mouse_move((event, cx) => this.pointerMoved(event, cx))
      .on_window_mouse_up("left", (_event, cx) => this.drop(details, cx))
      .child(div().relative().w_full().rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).shadow_lg().overflow_hidden()
        .child(body.id("details-body").max_h(tallest).overflow_y_scroll().track_scroll(this.scroll))
        .child(Scrollbar.vertical("details-body").absolute().inset_0()))
      .when(this.menu !== null, (el) => el.child(pointerMenu("details-menu", this.menu.at,
        menuSurface("details-menu-list", t, this.menu.block ? this.blockMenuItems(details, this.menu.block) : this.menuItems(details), close, { width: 260, tallest: 520 }), close)));
  }

  openMenu(block, cx) {
    this.menu = { block, at: this.pointer ?? { x: 20, y: 20 } };
    cx.notify();
  }
}

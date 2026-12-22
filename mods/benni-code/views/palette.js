// The palette: threads, projects, actions, pages, files and what was said, from one field. It lives in an overlay of
// its own (palette-open.js); what it runs goes through the mod's commands, which the window's copies receive.

import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle, Scrollbar } from "gpui-base";
import { closeOverlay, exec, layout, notify, pickFolder, run, shared, themes } from "herdr";
import { currentPlace, openNewThread, openThread, shownThread } from "../client-navigation.js";
import { latestShell } from "../client.js";
import { kbd } from "../ui/controls.js";
import { ago, baseName } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT, isDark, monoFont, tokens } from "../ui/tokens.js";
import { openFileInPanel } from "./files-request.js";
import { openPage } from "./chat-panels.js";
import { ALERT_CHOICES, alertChoice, chooseAlerts } from "./notifications.js";
import { paletteClosed } from "./palette-open.js";
import { askedMode, cloneName, isFolderName, paletteSections } from "./palette-model.js";
import { preference } from "./settings-preferences.js";
import { SEARCHABLE, sectionOf, themePair } from "./settings-model.js";
import { projectTile, stateLabel } from "./sidebar-row.js";
import { statusMark } from "./sidebar-model.js";

const PLACEHOLDERS = { all: "Chercher un thread, un projet, une action (> pour les actions seules)", actions: "Chercher une action", projects: "Dans quel projet ?", files: "Aller à un fichier", content: "Chercher dans les fichiers du projet", "link-pull": "Quelle pull request ? Un numéro ou des mots", "link-issue": "Quelle issue ? Un numéro ou des mots", themes: "Quel thème ?", clone: "Adresse du dépôt : https://… ou git@…", "new-project": "Nom du projet" };
const LINKS = { "link-pull": { list: "forge.pulls", items: "pullRequests", link: "thread.linkPullRequest", title: "Pull requests", icon: "git-pull-request" }, "link-issue": { list: "forge.issues", items: "issues", link: "thread.linkIssue", title: "Issues", icon: "circle-dot" } };
const LINKS_MAX = 40;
const PALETTE_CONTEXT = "BenniPalette";
const ASK_WAIT_MS = 160;
const INSIDE_FROM = 3;
const FOUND_MAX = 60;
let keysAreBound = false;

export class PaletteScreen {
  constructor(engine, { mode = "all", overlay }) {
    this.engine = engine;
    this.overlay = overlay;
    this.baseMode = mode;
    this.typed = "";
    this.highlighted = 0;
    this.sections = [];
    /** Answers of the engine for the words typed: threads that say them, files, lines. */
    this.found = { key: "", threads: [], entries: [] };
    /** The name of the theme shown before the list of themes tried others, null once one is chosen. */
    this.themeBefore = null;
  }

  /** The theme shown now: the one picked for this layout and this appearance. */
  get themeName() { return themePair(layout()?.theme)[isDark() ? "dark" : "light"]; }

  init(cx) {
    if (!keysAreBound) {
      keysAreBound = true;
      cx.bind_keys(Object.entries({ up: "up", down: "down", tab: "down", "shift-tab": "up", "cmd-k": "close" }).map(([keystroke, action]) => ({ keystroke, action: `benni_palette_${action}`, context: `${PALETTE_CONTEXT} > Input` })));
    }
    this.scroll = ScrollHandle.new();
    if (this.baseMode === "themes") this.startThemes();
    this.openField(cx);
    this.engine.follow(cx, () => ["shell"], (cx) => this.arrange(cx));
    this.arrange(cx);
  }

  openField(cx) {
    this.field = InputState.new({ placeholder: PLACEHOLDERS[this.baseMode] });
    this.field.on("change", (_event, cx) => { this.typed = this.field.value(); this.highlighted = 0; this.arrange(cx); this.ask(cx); });
    this.field.on("submit", (_event, cx) => this.choose(this.entries()[this.highlighted], cx));
    cx.timer.after(30, () => this.field.focus());
  }

  closed() {
    // A theme belongs to a layout: the one shown now may be another than the one the list was tried on.
    if (this.themeBefore !== null && this.previewed !== this.themeBefore && shared("layout") === this.layoutTried) run("app.theme", { name: this.themeBefore });
    paletteClosed();
  }

  get shell() { return this.engine.shell ?? latestShell(); }
  get asked() { return askedMode(this.typed, this.baseMode); }

  folder() {
    const { shell } = this;
    const place = currentPlace();
    const thread = shell?.threads.find((one) => one.id === shownThread());
    return thread?.folder ?? shell?.projects.find((one) => one.id === place.project)?.folder ?? shell?.projects[0]?.folder ?? null;
  }

  get project() {
    const { shell } = this;
    const id = shell?.threads.find((one) => one.id === shownThread())?.project ?? currentPlace().project;
    return shell?.projects.find((one) => one.id === id) ?? null;
  }

  /** The lists that are not the engine's: what the words typed can do. */
  ownSections(mode, query) {
    if (mode === "themes") {
      const named = themes().filter(({ name }) => name.toLowerCase().includes(query.toLowerCase()));
      return [false, true].map((light) => ({ title: light ? "Clairs" : "Sombres", entries: named.filter((one) => one.light === light).map((theme) => ({ theme, run: () => { this.themeBefore = null; run("app.theme", { name: theme.name }); } })) }));
    }
    if (mode === "clone") {
      const name = cloneName(query);
      return [{ title: "Cloner", entries: name === null ? [] : [{ id: "clone-go", label: `Cloner « ${name} » dans…`, icon: "download", stays: true, run: (cx) => this.clone(query, name, cx) }] }];
    }
    if (mode === "new-project") return [{ title: "Créer", entries: isFolderName(query) ? [{ id: "new-project-go", label: `Créer « ${query} » dans…`, icon: "folder-plus", stays: true, run: (cx) => this.createProject(query, cx) }] : [] }];
    return null;
  }

  clone(address, name, cx) {
    cx.spawn(async (cx) => {
      const parent = await pickFolder({ prompt: "Cloner ici" });
      if (parent) this.engine.act(cx, "project.clone", { url: address, parent, name }, () => this.leave());
    });
  }

  /** A folder with an empty repository, then its first thread. The palette stays until then: closing it stops the work. */
  createProject(name, cx) {
    cx.spawn(async (cx) => {
      const parent = await pickFolder({ prompt: "Créer ici" });
      if (!parent) return;
      try {
        const made = await exec("/bin/sh", ["-c", 'mkdir "$1" && git -C "$1" init -q', "sh", `${parent}/${name}`]);
        if (made.code !== 0) throw new Error(made.stderr.trim());
        openNewThread((await this.engine.rpc("project.add", { folder: `${parent}/${name}` })).id);
        this.leave();
      } catch (error) {
        notify({ title: "Le projet n'a pas été créé", body: error.message, level: "error" });
      }
    });
  }

  /** The list starts on the theme shown, which comes back if none is chosen. */
  startThemes() {
    this.themeBefore = this.previewed = this.themeName;
    this.layoutTried = shared("layout");
    const names = this.ownSections("themes", "").flatMap(({ entries }) => entries.map(({ theme }) => theme.name));
    this.highlighted = Math.max(0, names.indexOf(this.themeName));
  }

  /** The theme under the highlight shows behind the list; Escape brings back the one before. */
  preview() {
    const { theme } = this.entries()[this.highlighted] ?? {};
    if (!theme || theme.light === isDark() || this.asked.mode !== "themes") return;
    if (theme.name === this.previewed) return;
    this.previewed = theme.name;
    run("app.theme", { name: theme.name });
  }

  arrange(cx) {
    const { mode, query } = this.asked;
    const own = this.ownSections(mode, query);
    if (own !== null) {
      this.sections = own.filter(({ entries }) => entries.length > 0);
    } else if (mode in LINKS) {
      this.sections = [{ title: LINKS[mode].title, entries: this.found.entries }].filter(({ entries }) => entries.length > 0);
    } else if (mode === "files" || mode === "content") {
      this.sections = [{ title: mode === "files" ? "Fichiers" : "Lignes", entries: this.found.entries }].filter(({ entries }) => entries.length > 0);
    } else if (this.shell) {
      this.sections = paletteSections({ shell: this.shell, mode, query, foundInside: this.found.key === query ? this.found.threads : [], shownThread: shownThread(), project: this.project, settings: SEARCHABLE, byName: preference("projectOrder") === "name", now: Date.now() });
      if (mode !== "projects") this.sections = this.sections.map((section) => (section.title === "Actions" ? { ...section, entries: [...section.entries, ...this.ownActions(query)] } : section));
    }
    this.highlighted = Math.min(this.highlighted, Math.max(0, this.entries().length - 1));
    if (query !== "") this.preview();
    cx.notify();
  }

  /** Actions that need this view: they open another list, a picker, or change a choice kept here. */
  ownActions(query) {
    const words = query.toLowerCase();
    const alerts = ALERT_CHOICES.map((choice) => ({ id: `alerts-${choice.id}`, label: `Alertes : ${choice.label.toLowerCase()}`, icon: choice.icon, isChosen: alertChoice() === choice.id, run: () => chooseAlerts(choice.id) }));
    const own = [
      { id: "add-project", label: "Ajouter un projet…", icon: "folder-plus", run: (cx) => this.addProject(cx) },
      ...alerts,
      this.settingFlip("keepAwake", "Garder le Mac éveillé pendant qu'un agent travaille", "zap"),
      this.settingFlip("suggestNextMessage", "Proposer le prochain message", "sparkles"),
      { id: "herdr-palette", label: "Palette de Herdr", icon: "app-window", run: () => run("app.palette") },
      { id: "herdr-look", label: "Thème et apparence de Herdr", icon: "sliders-horizontal", run: () => run("app.settings", { section: "look" }) },
    ];
    return words === "" ? [] : own.filter(({ label }) => label.toLowerCase().includes(words));
  }

  /** A yes or no of the engine's settings. The palette stays until it is saved. */
  settingFlip(name, label, glyph) {
    const isChosen = this.shell?.settings[name] === true;
    return { id: `flip-${name}`, label, icon: glyph, isChosen, stays: true, run: (cx) => this.engine.act(cx, "settings.change", { [name]: !isChosen }, () => this.leave()) };
  }

  addProject(cx) {
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Ajouter" });
      if (folder) this.engine.act(cx, "project.add", { folder }, (project) => openNewThread(project.id));
      this.leave();
    });
  }

  /** Asks the engine what only it knows, once the typing pauses. */
  ask(cx) {
    const { mode, query } = this.asked;
    const folder = this.folder();
    const isAbout = { all: query.length >= INSIDE_FROM, "link-pull": this.project !== null, "link-issue": this.project !== null, files: folder !== null, content: folder !== null && query.length >= 2 }[mode] ?? false;
    if (!isAbout) return;
    const typed = this.typed;
    cx.timer.after(ASK_WAIT_MS, (cx) => {
      if (this.typed !== typed) return;
      const linked = (list) => async () => {
        const { list: method, items } = LINKS[list];
        const byNumber = /^#?\d+$/.test(query);
        const answer = await this.engine.rpc(method, { projects: [this.project.id], state: "all", ...(byNumber ? {} : { text: query }), limit: LINKS_MAX });
        return { threads: [], entries: answer[items].filter(({ number }) => !byNumber || String(number).startsWith(query.replace("#", ""))).map((one) => ({ linked: one, list })) };
      };
      const requests = {
        "link-pull": linked("link-pull"), "link-issue": linked("link-issue"),
        all: async () => ({ threads: (await this.engine.rpc("thread.search", { query })).threads, entries: [] }),
        files: async () => ({ threads: [], entries: (await this.engine.rpc("files.find", { folder, query, limit: FOUND_MAX })).entries.filter(({ kind }) => kind === "file").map(({ path }) => ({ file: path, line: null })) }),
        content: async () => ({ threads: [], entries: (await this.engine.rpc("files.search", { folder, query, limit: FOUND_MAX })).matches.map(({ path, line, text }) => ({ file: path, line, text: text.trim() })) }),
      };
      cx.spawn(async (cx) => {
        const found = await requests[mode]().catch(() => ({ threads: [], entries: [] }));
        if (this.typed !== typed) return;
        this.found = { key: query, ...found };
        this.arrange(cx);
      });
    });
  }

  entries() {
    return this.sections.flatMap(({ entries }) => entries);
  }

  move(by, cx) {
    const count = this.entries().length;
    if (count === 0) return;
    this.highlighted = (this.highlighted + by + count) % count;
    let child = this.highlighted;
    let before = 0;
    for (const { entries } of this.sections) {
      child += 1;
      before += entries.length;
      if (this.highlighted < before) break;
    }
    this.scroll.scroll_to_item(this.highlighted === 0 ? 0 : child);
    this.preview();
    cx.notify();
  }

  leave() {
    closeOverlay(this.overlay);
  }

  choose(entry, cx) {
    if (!entry) return;
    if (entry.mode) {
      this.baseMode = entry.mode;
      this.typed = "";
      this.highlighted = 0;
      if (entry.mode === "themes") this.startThemes();
      this.found = { key: "", threads: [], entries: [] };
      this.openField(cx);
      this.arrange(cx);
      return this.ask(cx);
    }
    if (entry.id === "add-project" || entry.stays) return entry.run(cx);
    if (entry.linked) return this.engine.act(cx, LINKS[entry.list].link, { id: shownThread(), number: entry.linked.number }, () => { notify({ title: `#${entry.linked.number} liée au thread`, level: "success", timeout: 2000 }); this.leave(); });
    if (entry.script) return this.engine.act(cx, "machine.startScript", { project: this.project.id, script: entry.script.id, folder: this.folder() }, ({ address }) => { this.leave(); run("terminal.peek", { terminal: address }); });
    this.leave();
    if (entry.thread) {
      openThread(entry.thread.id);
      if (entry.thread.unread) this.engine.act(cx, "thread.mark", { id: entry.thread.id, read: true });
    } else if (entry.project) openNewThread(entry.project.id);
    else if (entry.setting) { openPage("settings"); run(`benni-code.settings-${entry.setting.section}`); }
    else if (entry.file) openFileInPanel({ path: entry.file, line: entry.line });
    else if (entry.command) run(`benni-code.${entry.command}`);
    else entry.run(cx);
  }

  render() {
    const t = tokens();
    const count = this.entries().length;
    let at = -1;
    const list = v_flex().id("palette-list").absolute().inset_0().p(6).overflow_y_scroll().track_scroll(this.scroll)
      .children(this.sections.flatMap(({ title, entries }) => [
        div().px(10).pt(8).pb(4).flex_none().text_size(TEXT.small).font_medium().text_color(t.muted).child(title),
        ...entries.map((entry) => { at += 1; return this.line(entry, at, t); }),
      ]));
    return v_flex().id("palette").size_full().rounded(RADIUS.card).border_1().border_color(t.borderStrong).bg(t.popover).text_color(t.foreground).text_size(TEXT.body).overflow_hidden()
      .key_context(PALETTE_CONTEXT)
      .on_action("benni_palette_up", (_event, cx) => this.move(-1, cx)).on_action("benni_palette_down", (_event, cx) => this.move(1, cx)).on_action("benni_palette_close", () => this.leave())
      .child(h_flex().h(52).px(16).gap(12).flex_none().items_center().border_b_1().border_color(t.border)
        .child(icon("search", 17, t.muted)).child(div().flex_1().min_w(0).child(Input.new(this.field))).child(kbd("Échap", t)))
      .child(div().relative().flex_1().min_h(0).child(list).child(Scrollbar.vertical("palette-list").absolute().inset_0())
        .when(count === 0, (el) => el.child(v_flex().absolute().inset_0().items_center().justify_center().text_color(t.muted).text_size(TEXT.row).child(this.typed === "" ? "Écris pour chercher" : this.asked.mode === "clone" ? "Ce n'est pas une adresse git" : "Rien trouvé"))));
  }

  line(entry, index, t) {
    const line = h_flex().id(`entry-${index}`).h(entry.text ? 44 : 36).px(10).gap(10).flex_none().items_center().rounded(RADIUS.lg).cursor_pointer()
      .when(index === this.highlighted, (el) => el.bg(t.hover)).hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => this.choose(entry, cx));
    const side = (text) => div().flex_none().max_w(220).truncate().text_size(TEXT.note).text_color(t.muted).child(text);
    const main = (text) => div().flex_1().min_w(0).truncate().child(text);
    const { shell } = this;
    if (entry.thread) {
      const { thread } = entry;
      const name = shell.projects.find((one) => one.id === thread.project)?.name ?? "Sans projet";
      return line.child(projectTile(name, 18)).child(main(thread.title)).child(side(name)).child(statusMark(thread) ? stateLabel(thread, t, Date.now()) : side(ago(thread.updatedAt, Date.now())));
    }
    if (entry.project) return line.child(projectTile(entry.project.name, 18)).child(main(entry.project.name)).child(side(entry.project.folder));
    if (entry.text) return line.child(icon("file", 15, t.muted)).child(v_flex().flex_1().min_w(0).child(div().truncate().font_family(monoFont()).text_size(TEXT.note).child(entry.text)).child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(`${entry.file}:${entry.line}`)));
    if (entry.linked) return line.child(icon(LINKS[entry.list].icon, 16, t.muted)).child(main(entry.linked.title)).child(side(`#${entry.linked.number}`));
    if (entry.setting) return line.child(icon(sectionOf(entry.setting.section)?.icon ?? "settings", 16, t.muted)).child(main(entry.setting.title)).child(side(sectionOf(entry.setting.section)?.label ?? ""));
    if (entry.theme) return line.child(h_flex().gap(3).children(["background", "foreground", "accent", "ansi2", "ansi3", "ansi1"].map((name) => div().size(12).rounded_full().border_1().border_color(t.borderStrong).bg(entry.theme.colors[name])))).child(main(entry.theme.name)).when(entry.theme.name === this.themeName, (el) => el.child(icon("check", 14)));
    if (entry.file) return line.child(icon("file", 15, t.muted)).child(main(baseName(entry.file))).child(side(entry.file));
    return line.child(icon(entry.icon, 16, t.muted)).child(main(entry.label)).when(entry.isChosen === true, (el) => el.child(icon("check", 14))).when(Boolean(entry.keys), (el) => el.child(kbd(entry.keys, t)));
  }
}

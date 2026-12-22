// Settings: sections at the left with a search over every setting, the chosen one at the right.
// Only what has an effect today is here (settings-model.js SEARCHABLE lists it all).

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { appHome, exec, notify, readTextFile, run } from "herdr";
import { emptyState, iconButton, label, scrollArea, skeletonLine } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { RADIUS, TEXT, tokens } from "../ui/tokens.js";
import { openPage, shownPage } from "./chat-panels.js";
import { ForgeAccounts } from "./settings-forges.js";
import { ProjectGrants } from "./settings-grants.js";
import { HerdrSettings } from "./settings-herdr.js";
import { KeyEditor } from "./settings-keys.js";
import { NAVIGATION, SEARCHABLE, searchSettings, sectionOf } from "./settings-model.js";
import { FORM_WIDTH, centered, confirmDialog, pageFrame, settingRow } from "./settings-page.js";
import { ENGINE_FREE_PANELS, PANELS, engineDown } from "./settings-panels.js";
import { NEW_ACTION, OfferedActions } from "./settings-actions.js";
import { hasBlock } from "./settings-rows.js";
import { McpServers } from "./settings-tools.js";
import { LayoutUpdate } from "./settings-update.js";
import { WorktreeCleanup } from "./settings-worktrees.js";
import { execHome } from "../client.js";

const SECTION_KEY = "settings.section";
const LIT_MS = 2500;
const NAV_WIDTH = 236;
const COLUMN_WIDTH = FORM_WIDTH + 48;
const ENGINE_CHECK_MS = 1500;
const CLAUDE_LATEST = "https://registry.npmjs.org/@anthropic-ai/claude-code/latest";

export class SettingsScreen {
  constructor(engine) {
    this.engine = engine;
    this.section = sectionOf(localStorage.getItem(SECTION_KEY))?.id ?? "general";
    this.herdr = new HerdrSettings();
    this.openMenu = null;
    this.question = null;
    /** The setting a search just led to. */
    this.lit = null;
    this.project = null;
    /** The repositories of the project open: { project, list }. */
    this.repositories = null;
    this.archived = null;
    this.about = null;
    this.installed = null;
    this.claudeVersion = null;
    /** The latest one published, once asked. */
    this.claudeLatest = null;
    this.shells = [];
    this.forges = new ForgeAccounts(engine);
    this.grants = new ProjectGrants(engine);
    this.offers = new OfferedActions(engine);
    this.newScript = { ...NEW_ACTION };
    this.mcp = new McpServers(engine);
    this.keyEditor = new KeyEditor();
    this.layoutUpdate = new LayoutUpdate();
    this.shownEmails = new Set();
    this.isRefreshing = false;
    this.worktrees = new WorktreeCleanup(engine);
  }

  init(cx) {
    const field = (placeholder) => {
      const state = InputState.new({ placeholder });
      state.on("change", (_event, cx) => cx.notify());
      return state;
    };
    this.search = field("Rechercher");
    this.search.on("submit", (_event, cx) => { const [first] = searchSettings(this.search.value(), hasBlock); if (first) this.reveal(first, cx); });
    this.fields = {
      keys: field("Filtrer par action ou par touche"), archives: field("Rechercher un titre, un projet, une branche"), font: field("Filtrer les polices"), worktrees: field("~/worktrees"),
      projectName: field("Nom"), scriptName: field("Nom"), scriptCommand: field("Commande, comme npm run dev"),
    };
    this.scroll = ScrollHandle.new();
    this.engine.follow(cx, () => ["shell", ...(this.section === "maintenance" ? ["machine"] : [])], (cx) => {
      if (this.engine.state.epoch !== this.epoch) {
        this.epoch = this.engine.state.epoch;
        this.enter(cx);
      }
    });
  }

  /** « settings-appearance »: for keys, the palette and the other screens. */
  command(name, cx) {
    const wanted = sectionOf(name.replace(/^settings-/, ""));
    if (name.startsWith("settings-") && wanted && !wanted.page) this.go(wanted.id, cx);
  }

  go(section, cx) {
    const { page } = sectionOf(section);
    if (page) return openPage(page);
    this.section = section;
    this.project = null;
    this.openMenu = null;
    this.lit = null;
    localStorage.setItem(SECTION_KEY, section);
    this.scroll.scroll_to_item(0);
    this.engine.refollow(cx);
    this.enter(cx);
    cx.notify();
  }

  /** Reads what the section shows beyond the shell. */
  enter(cx) {
    this.herdr.load(cx);
    if (this.engine.shell) this.fields.worktrees.set_value(this.engine.shell.settings.worktreesFolder);
    if (this.section === "archives") this.loadArchives(cx);
    if (this.section === "maintenance") this.loadAbout(cx);
    if (this.section === "worktrees") this.worktrees.load(cx);
    if (this.section === "update") this.layoutUpdate.enter(cx);
    if (this.section === "about" || this.section === "accounts") this.loadVersions(cx);
    if (this.section === "forges" && this.engine.shell) this.forges.load(cx);
    if (this.section === "terminals") this.loadShells(cx);
    if (this.section === "tools" && this.engine.shell) this.mcp.enter(cx);
  }

  loadArchives(cx) {
    this.engine.act(cx, "thread.archived", {}, ({ threads }) => { this.archived = threads; });
  }

  loadAbout(cx) {
    this.engine.act(cx, "engine.about", {}, (about) => { this.about = about; });
  }

  /** Asks each login for its limits now; one that fails says why on its card. */
  refreshAccounts(cx) {
    this.isRefreshing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      await this.engine.rpc("account.refresh").catch((error) => notify({ title: "Les limites n'ont pas été relues", body: error.message, level: "error" }));
      this.isRefreshing = false;
      cx.notify();
    });
  }

  loadShells(cx) {
    cx.spawn(async (cx) => {
      this.shells = (await readTextFile("/etc/shells") ?? "").split("\n").filter((line) => line.startsWith("/"));
      cx.notify();
    });
  }

  lookForClaude(cx) {
    this.isLookingForClaude = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const told = await exec("curl", ["-sS", "--max-time", "15", CLAUDE_LATEST]).catch(() => null);
      try {
        this.claudeLatest = JSON.parse(told?.stdout || "{}").version ?? null;
      } catch {
        this.claudeLatest = null;
      }
      if (this.claudeLatest === null) notify({ title: "La dernière version est inconnue", body: "Le registre npm n'a pas répondu.", level: "warning" });
      this.isLookingForClaude = false;
      cx.notify();
    });
  }

  updateClaude(cx) {
    this.engine.act(cx, "machine.startTerminal", { folder: execHome(), command: "claude update" }, ({ address }) => { this.claudeLatest = null; run("terminal.peek", { terminal: address }); });
  }

  loadVersions(cx) {
    cx.spawn(async (cx) => {
      this.installed = JSON.parse(await readTextFile(`${appHome()}/hc-layout.json`).catch(() => null) ?? "null");
      const version = await exec("claude", ["--version"]).catch(() => null);
      this.claudeVersion = version?.code === 0 ? version.stdout.trim() : "Introuvable";
      cx.notify();
    });
  }

  reveal(item, cx) {
    this.search.set_value("");
    if (item.section !== this.section) this.go(item.section, cx);
    if (sectionOf(item.section).page) return;
    this.lit = item.id;
    this.scroll.scroll_to_item(this.placeOf(item));
    cx.spawn(async (cx) => {
      await cx.sleep(LIT_MS);
      if (this.lit === item.id) this.lit = null;
      cx.notify();
    });
    cx.notify();
  }

  /** Where the item's group stands: a group with nothing to show is not drawn. */
  placeOf({ section, group = 0 }) {
    return this.canShow(section) ? PANELS[section](this, tokens()).slice(0, group).filter(Boolean).length : 0;
  }

  canShow(section) {
    return this.engine.shell !== null || ENGINE_FREE_PANELS.has(section);
  }

  openProject(id, cx) {
    this.project = id;
    const project = this.engine.shell.projects.find((one) => one.id === id);
    if (project) this.grants.load(project.id, cx);
    if (project) this.offers.load(project.id, cx);
    if (project) this.engine.act(cx, "project.repositories", { id }, ({ repositories }) => { this.repositories = { project: id, list: repositories }; });
    this.newScript = { ...NEW_ACTION };
    this.fields.projectName.set_value(project?.name ?? "");
    this.fields.scriptName.set_value("");
    this.fields.scriptCommand.set_value("");
    this.scroll.scroll_to_item(0);
    cx.notify();
  }

  /** Asks the engine to leave; the poll of any screen then starts another. */
  restartEngine(cx) {
    this.about = null;
    cx.spawn(async (cx) => {
      await this.engine.rpc("engine.stop").catch(() => {});
      await cx.sleep(ENGINE_CHECK_MS);
      this.engine.refollow(cx);
      cx.notify();
    });
  }

  /** The row of SEARCHABLE named `id`: its title is the one the search shows. */
  row(id, description, control, t) {
    return settingRow(id, SEARCHABLE.find((item) => item.id === id).title, description, t, control, { lit: this.lit === id });
  }

  render() {
    const t = tokens();
    const { shell, problem } = this.engine;
    const section = sectionOf(this.section);
    const project = this.section === "projects" ? shell?.projects.find(({ id }) => id === this.project) : null;
    const back = (cx) => { this.project = null; cx.notify(); };
    const crumbs = [{ label: section.label, onPress: back }, ...(project ? [{ label: project.name }] : [])];
    const groups = this.canShow(this.section) ? PANELS[this.section](this, t).filter(Boolean) : [v_flex().gap(20).children([240, 300, 200].map((width) => skeletonLine(width, t, 12)))];
    const column = v_flex().pt(24).pb(48).gap(28).children(groups.map((group) => centered(div().w_full().max_w(COLUMN_WIDTH).px(24).child(group))));
    const body = h_flex().size_full().min_h(0)
      .child(this.navigation(t))
      .child(v_flex().flex_1().min_w(0).h_full()
        .when(problem !== null, (el) => el.child(div().p(12).child(engineDown(problem ?? "", t))))
        .child(scrollArea("settings-body", column, { handle: this.scroll })));
    return pageFrame("settings", "Réglages", t, { crumbs, body })
      .when(this.question !== null && shownPage() === "settings", (el) => el.child(confirmDialog(t, this.question, () => { this.question = null; })))
      .when(this.worktrees.isAsking && shownPage() === "settings", (el) => el.child(this.worktrees.dialog(t)));
  }

  navigation(t) {
    const query = this.search.value().trim();
    const box = h_flex().h(32).flex_none().px(8).gap(8).items_center().rounded(RADIUS.md).text_color(t.muted).hover((s) => s.bg(t.hover)).child(icon("search", 15))
      .child(div().flex_1().min_w(0).text_color(t.foreground).child(Input.new(this.search)))
      .when(query !== "", (el) => el.child(iconButton("clear-settings-search", "x", "Effacer", t, (cx) => { this.search.set_value(""); cx.notify(); }, { size: 20, glyph: 12 })));
    return v_flex().w(NAV_WIDTH).h_full().flex_none().px(8).pt(12).gap(12).border_r_1().border_color(t.border).child(box).child(query === "" ? this.sections(t) : this.results(query, t));
  }

  sections(t) {
    const line = ({ id, label: text, icon: glyph, page }) => h_flex().id(`section-${id}`).h(32).px(10).gap(10).flex_none().items_center().rounded(RADIUS.md).text_size(TEXT.row).cursor_pointer()
      .text_color(id === this.section ? t.foreground : t.muted).when(id === this.section, (el) => el.bg(t.sidebarActive).font_medium()).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_event, cx) => this.go(id, cx)).child(icon(glyph, 15)).child(label(text)).when(Boolean(page), (el) => el.child(icon("arrow-right", 12, t.faint)));
    return scrollArea("settings-sections", v_flex().gap(14).pb(12).children(NAVIGATION.map(({ title, sections }) => v_flex().gap(1)
      .when(title !== null, (el) => el.child(div().px(10).pb(4).text_size(TEXT.note).font_medium().text_color(t.faint).child(title ?? ""))).children(sections.map(line)))));
  }

  results(query, t) {
    const found = searchSettings(query, hasBlock);
    if (found.length === 0) return emptyState("no-setting", "search", "Aucun réglage trouvé", "Essaie un autre mot.", t);
    return scrollArea("settings-results", v_flex().gap(1).pb(12).children(found.map((item) => h_flex().id(`result-${item.id}`).min_h(44).px(10).py(5).gap(10).flex_none().items_center().rounded(RADIUS.md).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => this.reveal(item, cx)).child(icon(sectionOf(item.section).icon, 15, t.muted))
      .child(v_flex().flex_1().min_w(0).child(div().truncate().text_size(TEXT.row).child(item.title)).child(div().truncate().text_size(TEXT.small).text_color(t.muted).child(sectionOf(item.section).label))))));
  }
}

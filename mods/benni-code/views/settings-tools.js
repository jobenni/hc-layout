// The MCP servers Claude has in a project: their state, turned on or off, signed in to, added and removed.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Textarea, TextareaState } from "gpui-base";
import { run } from "herdr";
import { shownThread } from "../client-navigation.js";
import { badge, button, emptyState, iconButton, notice, skeletonLine, toggle } from "../ui/controls.js";
import { plural } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { note, selectMenu, settingsGroup, textAreaBox, textBox } from "./settings-page.js";
import { SCOPES, SCOPE_WORDS, SERVER_STATES, TRANSPORTS, emptyValues, inOrder, serverOfForm } from "./settings-tools-model.js";

const NEW_FORM = { transport: "stdio", scope: "local", kept: [], changes: null, problem: null };

export class McpServers {
  constructor(engine) {
    this.engine = engine;
    this.project = null;
    this.servers = null;
    this.problem = null;
    this.isReading = false;
    /** The form of a new server, null while closed. */
    this.form = null;
    this.busy = new Set();
  }

  /** The project of the thread shown first: its servers are those one wonders about. */
  enter(cx) {
    const { projects, threads } = this.engine.shell;
    if (!projects.some(({ id }) => id === this.project)) this.project = threads.find(({ id }) => id === shownThread())?.project ?? (projects.find(({ hidden }) => !hidden) ?? projects[0])?.id ?? null;
    if (this.servers === null) this.load(cx);
  }

  choose(project, cx) {
    this.project = project;
    this.servers = null;
    this.form = null;
    this.load(cx);
  }

  load(cx) {
    const { project } = this;
    if (project === null) return;
    this.isReading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let answer;
      try {
        answer = { servers: (await this.engine.rpc("mcp.servers", { project })).servers, problem: null };
      } catch (error) {
        answer = { servers: this.servers ?? [], problem: error.message };
      }
      if (project !== this.project) return;
      Object.assign(this, answer, { isReading: false });
      this.busy.clear();
      cx.notify();
    });
  }

  change(method, params, cx) {
    this.busy.add(params.name);
    cx.notify();
    cx.spawn(async (cx) => {
      await this.engine.rpc(method, { project: this.project, ...params }).catch((error) => { this.problem = error.message; });
      this.load(cx);
    });
  }

  openForm(cx) {
    this.form = { ...NEW_FORM, name: InputState.new({ placeholder: "Nom, comme linear" }), target: InputState.new({ placeholder: "npx -y @exemple/serveur-mcp" }), values: TextareaState.new({ placeholder: "NOM=valeur, une par ligne", rows: 2 }) };
    cx.notify();
  }

  /** What it runs and its values stay in the engine: the command is written again, a value left empty is kept. */
  openChange(server, cx) {
    this.openForm(cx);
    const { name, transport, scope, env, headers } = server;
    Object.assign(this.form, { changes: name, transport: transport === "other" ? "stdio" : transport, scope, kept: transport === "stdio" ? env : headers });
    this.form.name.set_value(name);
    this.form.values.set_value(emptyValues(server));
  }

  save(cx) {
    const { name, target, values, transport, scope, kept, changes } = this.form;
    const { problem = null, ...server } = serverOfForm({ name: name.value(), target: target.value(), values: values.value(), transport, scope, kept });
    this.form.problem = problem;
    cx.notify();
    if (problem !== null) return;
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc(changes ? "mcp.change" : "mcp.add", { project: this.project, ...server });
        this.form = null;
        this.load(cx);
      } catch (error) {
        if (this.form) this.form.problem = error.message;
      }
      cx.notify();
    });
  }

  row(page, server, t) {
    const { name, scope, state, place, transport, tools } = server;
    const look = SERVER_STATES[state];
    const isBusy = this.busy.has(name);
    const remove = () => { page.question = { title: `Retirer « ${name} » ?`, body: `Claude ne l'aura plus, ${SCOPE_WORDS[scope]}. Ses réglages sont perdus.`, confirm: "Retirer", run: (cx) => this.change("mcp.remove", { name, scope }, cx) }; };
    return h_flex().id(`mcp-${name}`).w_full().min_h(54).px(16).py(8).gap(12).items_center()
      .child(icon("plug", 15, t.muted))
      .child(v_flex().flex_1().min_w(0).gap(2).child(h_flex().gap(8).items_center().child(div().min_w(0).truncate().font_medium().child(name)).child(badge(look.label, t[look.tone])))
        .child(note([place || transport, tools === null ? null : plural(tools, "outil"), SCOPE_WORDS[scope]].filter(Boolean).join(" · "), t)))
      .when(state === "needs-sign-in", (el) => el.child(button(`mcp-sign-${name}`, "Se connecter", "outline", t, (cx) => this.engine.act(cx, "mcp.signIn", { project: this.project, name }, ({ address }) => run("terminal.peek", { terminal: address })), { height: 24 })))
      .when(scope !== "other", (el) => el.child(iconButton(`mcp-change-${name}`, "pencil", "Modifier ce serveur", t, (cx) => this.openChange(server, cx), { size: 24, disabled: isBusy })).child(iconButton(`mcp-remove-${name}`, "trash-2", "Retirer ce serveur", t, (cx) => { remove(); cx.notify(); }, { size: 24, disabled: isBusy })))
      .child(toggle(`mcp-on-${name}`, state !== "disabled", t, (cx) => this.change("mcp.enable", { name, enabled: state === "disabled" }, cx), { disabled: isBusy }));
  }

  formView(page, t) {
    const { form } = this;
    const pick = (key) => (id, cx) => { form[key] = id; cx.notify(); };
    const field = (title, content) => v_flex().w_full().gap(5).child(note(title, t)).child(content);
    const isNew = form.changes === null;
    return v_flex().id("mcp-form").w_full().px(16).py(14).gap(12)
      .when(!isNew, (el) => el.child(notice("mcp-changing", `Tu modifies « ${form.changes} ». Écris de nouveau ${form.transport === "stdio" ? "sa commande entière" : "son adresse"} : l'app ne la montre pas. Une valeur laissée vide garde celle d'aujourd'hui.`, "info", t)))
      .child(h_flex().w_full().gap(10).items_end().when(isNew, (el) => el.child(field("Nom", textBox(form.name, t)))).child(field("Se lance par", selectMenu(page, "mcp-transport", TRANSPORTS, form.transport, t, pick("transport"), { fill: true, corner: "top_left" }))).when(isNew, (el) => el.child(field("Pour", selectMenu(page, "mcp-scope", SCOPES, form.scope, t, pick("scope"), { fill: true, corner: "top_left" })))))
      .child(field(form.transport === "stdio" ? "Commande" : "Adresse", textBox(form.target, t)))
      .child(field(form.transport === "stdio" ? "Variables d'environnement, facultatives" : "En-têtes, facultatifs", textAreaBox(Textarea.new(form.values), t)))
      .when(form.scope === "project", (el) => el.child(notice("mcp-shared", "Ces réglages, valeurs comprises, vont dans .mcp.json, que le dépôt partage.", "warning", t)))
      .when(form.problem !== null, (el) => el.child(notice("mcp-form-problem", form.problem ?? "", "error", t)))
      .child(h_flex().gap(8).justify_end().child(button("mcp-cancel", "Annuler", "ghost", t, (cx) => { this.form = null; cx.notify(); })).child(button("mcp-add", form.changes ? "Enregistrer" : "Ajouter", "primary", t, (cx) => this.save(cx))));
  }

  render(page, t) {
    const { projects } = this.engine.shell;
    const options = projects.filter(({ hidden, id }) => !hidden || id === this.project).map(({ id, name }) => ({ id, label: name })).sort((a, b) => a.label.localeCompare(b.label, "fr"));
    const rows = this.form ? [this.formView(page, t)] : [];
    const servers = this.servers === null ? [div().p(16).child(skeletonLine(260, t))] : this.servers.length === 0 ? [div().w_full().h(200).child(emptyState("mcp-none", "plug", "Aucun serveur MCP", "Un serveur donne à Claude des outils de plus dans ce projet.", t))] : inOrder(this.servers).map((server) => this.row(page, server, t));
    return v_flex().w_full().gap(12)
      .when(this.problem !== null, (el) => el.child(notice("mcp-problem", this.problem ?? "", "warning", t)))
      .child(settingsGroup("mcp", "Serveurs MCP", t, {
        description: "Ceux que Claude charge dans un projet. Un fil déjà ouvert les prend à son prochain message.",
        action: h_flex().gap(8).items_center().child(selectMenu(page, "mcp-project", options, this.project, t, (id, cx) => this.choose(id, cx), { width: 190 })).child(iconButton("mcp-reload", "refresh-cw", "Relire leur état", t, (cx) => this.load(cx), { disabled: this.isReading })).child(button("mcp-new", "Ajouter", "outline", t, (cx) => this.openForm(cx), { icon: "plus", disabled: this.form !== null || this.project === null })),
        rows: [...rows, ...servers],
      }));
  }
}

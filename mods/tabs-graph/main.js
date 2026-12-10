import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, settings, checking } from "herdr";
import { cockpitButtonState } from "./cockpit-button.js";
import { pipelinePill } from "./pipeline-pill.js";

// A recording's minutes in the pipeline pill: refreshed this often, only while one records.
const RECORDING_REFRESH_MS = 15000;
const RECORDING_PULSE = { from: 1, to: 0.35, period: 1200 };

const localClock = (ms) => {
  const at = new Date(ms);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
};

const cockpitChains = () => {
  const chains = shared("benni.cockpit.signal")?.chains;
  return Array.isArray(chains) ? chains : [];
};

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Repeated from benni-spaces main.js (Herdr refuses imports between mods).
function countPill(count, t, tint = null) {
  return div().h(16).min_w(16).px(5).flex_none().rounded_full().flex().items_center().justify_center()
    .text_size(10).font_semibold().bg(tint ? tint + "26" : t.hover).text_color(tint ?? t.muted).child(String(count));
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    if (checking()) return;
    cx.timer.every(RECORDING_REFRESH_MS, (cx) => {
      if (cockpitChains().some(chain => chain.state === "recording")) cx.notify();
    });
  }

  // Under `herdr-app check` no chain exists: one pill per look, so the check draws them all.
  pipelinePills(t, stop) {
    if (!checking()) return [this.pipelinePill(t, stop)].filter(Boolean);
    const sample = (state) => ({ id: state, state, meeting: "Point hebdo Synovo", startedAt: Date.now() - 12 * 60000 });
    return [["recording", "ready"], ["failed"], ["ready"], ["transcribing"], ["queued"]]
      .map((states) => this.pipelinePill(t, stop, states.map(sample)));
  }

  // The Cockpit's recording chain, most urgent first (benni-cockpit's signal): a click shows the
  // Cockpit, or reviews a ready or unsent fiche; ■ stops a recording in one click.
  pipelinePill(t, stop, chains = cockpitChains()) {
    const pill = pipelinePill(chains, Date.now(), localClock);
    if (!pill) return null;
    const alert = pill.look === "alert";
    const mark = {
      recording: () => div().size(8).flex_none().rounded_full().bg(t.blocked).loop("opacity", RECORDING_PULSE),
      spinner: () => svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.muted).spin(900),
      ring: () => div().size(7).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim),
      accent: () => div().size(7).flex_none().rounded_full().bg(t.accent),
      alert: () => div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!"),
    }[pill.mark]();
    const open = () => {
      if (pill.click === "review") { setShared("benni.cockpit.review", pill.chainId); run("benni-cockpit.review"); }
      else run("layout.show", { id: "cockpit" });
    };
    return h_flex().id(`cockpit-pipeline-${pill.chainId}`).h(26).px(8).gap(6).flex_none().items_center().rounded(6).text_size(12)
      .bg(alert ? t.blocked + "1a" : t.chrome).text_color(alert ? t.blocked : pill.look === "ready" ? t.foreground : t.muted)
      .when(alert, el => el.font_semibold())
      .hover(s => s.bg(alert ? t.blocked + "26" : t.hover)).active(s => s.bg(alert ? t.blocked + "33" : t.selected))
      .on_mouse_down("left", stop).tooltip(pill.tooltip).on_click(open)
      .child(mark)
      .child(pill.text)
      .when(Boolean(pill.more), el => el.child(div().text_size(10.5).font_normal().text_color(t.dim).child(pill.more)))
      .when(pill.stop, el => el.child(div().w(1).h(14).flex_none().bg(t.blocked + "55"))
        .child(h_flex().id(`cockpit-pipeline-stop-${pill.chainId}`).size(18).flex_none().items_center().justify_center().rounded(4).bg(t.blocked + "26")
          .hover(s => s.bg(t.blocked + "40")).tooltip("Arrêter l'enregistrement")
          .on_mouse_down("left", stop)
          .on_click((_e, cx) => { cx.stop_propagation(); run("benni-cockpit.stop-recording"); })
          .child(div().size(8).rounded(2).bg(t.blocked))));
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const update = shared("benni.update"); // written by benni-spaces and benni-settings: { installed, latest }
    const updateAvailable = !!(update?.installed && update.latest && update.installed !== update.latest);
    // Every machine's runs, as benni-routines last read them: { [machine]: { runs, ... } }.
    const runningRoutines = Object.values(shared("benni.machines.routines") ?? {}).flatMap(store => store?.runs ?? []).filter(r => r.status === "running").length;
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), "graph", "issues"];
    // The Cockpit column (benni-cockpit), open in every space alike: not a panel of panel-body.
    const cockpit = find(root, "cockpit");
    const cockpitOpen = Boolean(cockpit) && !cockpit.hidden;
    const cockpitState = cockpitButtonState(shared("benni.cockpit.signal"), w?.platform);
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().children(shown.map(item)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .child(panelButton("graph", "Graph", "mods/git-graph/icons/graph.svg"))
      .child(panelButton("issues", "Issues", "mods/gh-issues/icons/issue.svg"))
      .child(h_flex().id("routines").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12).bg(t.chrome).text_color(t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop).tooltip(runningRoutines ? `Routines · ${runningRoutines} en cours` : "Routines")
        .on_click(() => run("benni-routines.open"))
        .child(runningRoutines ? svg("mods/workspace-chrome/spinner.svg").size(14).text_color(t.working).spin(900) : svg("mods/workspace-chrome/clock.svg").size(14))
        .child("Routines"))
      .when(Boolean(cockpit) || checking(), el => el.children(this.pipelinePills(t, stop)))
      .when(Boolean(cockpit), el => el.child(h_flex().id("cockpit").h(26).px(8).gap(5).flex_none().items_center().rounded(6).text_size(12)
        .bg(cockpitOpen ? t.selected : t.chrome).text_color(cockpitOpen ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).active(s => s.bg(t.selected)).on_mouse_down("left", stop).tooltip(cockpitState.tooltip)
        .on_click(() => run("layout.toggle", { id: "cockpit" }))
        .child(svg("mods/benni-cockpit/icons/gauge.svg").size(14))
        .child("Cockpit")
        .when(cockpitState.waiting > 0, el => el.child(countPill(cockpitState.waiting, t, t.blocked)))
        .when(cockpitState.otherWaits, el => el.child(div().size(6).flex_none().rounded_full().bg(t.accent)))))
      .child(button("settings", svg("mods/workspace-chrome/settings.svg").size(14), () => openOverlay({ mod: "benni-settings", kind: "dialog", width: 680, height: 460 }))
        .relative().tooltip(updateAvailable ? "Réglages · mise à jour disponible" : "Réglages")
        .when(updateAvailable, el => el.child(div().absolute().top(4).right(4).size(7).rounded(4).bg(t.accent).border(1).border_color(t.chrome))))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs-graph/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs-graph/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs-graph/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}

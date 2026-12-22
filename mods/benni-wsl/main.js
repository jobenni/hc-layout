// WSL: spaces in Linux, through WSL 2. Ported from herdr-wsl's `wsl` mod (MIT, github.com/emoss08/herdr-wsl,
// LICENSE alongside), gated by Réglages › WSL: shared("benni.wsl") on, and only on Windows.
//
// The distro is a Herdr machine (`wsl` by default) reached over ssh, set up by setup-wsl.ps1 (herdr-wsl's
// setup.ps1), which benni-settings starts as the hc terminal `wsl-setup` when the option is turned on. It writes
// <appHome>/benni/wsl.json ({ machine, distro, port, redirect_local }). This mod follows that terminal into
// shared("benni.wsl.setup"), publishes the machine's name in shared("benni.wsl.machine"), keeps the distro running
// (WSL stops an idle distro, and the machine with it), reconnects the machine when the distro is back, shows
// the connection, and opens new spaces there. Off, it starts nothing: its block stays alive once shown, so
// every timer checks the option.
import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { appHome, checking, exec, hc, machines, nextCommand, panes, readTextFile, run, setShared, shared, spaces, terminals, theme, window } from "herdr";

// Repeated in benni-spaces and benni-settings (Herdr refuses imports between mods).
const WSL_OPTION_KEY = "benni.wsl";
const WSL_MACHINE_KEY = "benni.wsl.machine";
const WSL_SETUP_KEY = "benni.wsl.setup"; // { phase: "running" | "failed" | "done", error }
const WSL_SETUP_TERMINAL = "wsl-setup";
const wslConfigPath = () => `${appHome()}/benni/wsl.json`;
const wslOptionOn = () => shared(WSL_OPTION_KEY) === true && window()?.platform === "windows";

// The script's own last words: its `error: ...` line (Fail), else the last line it printed.
function setupFailure(output) {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const error = [...lines].reverse().find((l) => l.startsWith("error:"));
  return error ? error.slice("error:".length).trim() : lines.at(-1) ?? "setup-wsl.ps1 stopped";
}

const KEEPALIVE = "wsl-keepalive"; // hidden local terminal holding a wsl.exe session open
const NUDGE_EVERY = 15000;        // ms between reconnect attempts while the machine is offline
const REDIRECT_AFTER = 2500;      // ms a new local space has to show it's more than a bare shell
const RAIL_WIDTH = 160;           // narrower, the sidebar is a rail: just the dot

const STATE = {
  ready: { word: "connected", color: (t) => t.ansi2 },
  loading: { word: "connecting", color: (t) => t.ansi3 },
  unavailable: { word: "offline", color: (t) => t.blocked },
  missing: { word: "not set up", color: (t) => t.dim },
  settingUp: { word: "setting up…", color: (t) => t.ansi3 },
  setupFailed: { word: "setup failed", color: (t) => t.blocked },
};

// WSL's default distro: the `*` row of `wsl -l -v`. wsl.exe writes UTF-16, hence the NULs.
async function defaultDistro() {
  try {
    const r = await exec("wsl.exe", ["-l", "-v"]);
    const text = r.stdout.replaceAll("\u0000", "").replaceAll(String.fromCharCode(0xfeff), "");
    const row = text.split(/\r?\n/).find((l) => l.trim().startsWith("*"));
    return row?.trim().slice(1).trim().split(/\s+/)[0] || null;
  } catch { return null; }
}

export default class Wsl extends View {
  init(_props, cx) {
    this.width = 240;
    this.machine = "wsl";
    this.distro = null;      // null: WSL's default distro
    this.redirect = false;   // config redirect_local
    this.why = null;         // hc's reason while the machine is offline
    this.lastNudge = 0;
    this.launched = 0;       // when the keepalive was last started
    this.configRead = false; // benni/wsl.json read (or found missing)
    this.distroAsked = false; // WSL asked for its default distro
    this.seen = new Set(spaces().map((s) => s.id)); // spaces there at start are never redirected
    if (checking()) return;
    this.followingSetup = true; // a setup may have been running before this copy started
    cx.spawn(async (cx) => {
      await this.readConfig();
      this.configRead = true;
      this.health(cx);
      cx.notify();
    });
    // On timers, not on render: an idle window doesn't render, and the session must
    // come back after `wsl --shutdown`. Both checks read only Herdr's live data.
    cx.timer.every(5000, (cx) => this.health(cx));
    cx.timer.every(1000, (cx) => this.watchLocal(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (!wslOptionOn()) continue;
        if (c === "new-space") this.newSpace();
        if (c === "reconnect") this.wake(cx, true);
        cx.notify();
      }
    });
  }

  async readConfig() {
    try {
      const cfg = JSON.parse((await readTextFile(wslConfigPath())) ?? "{}");
      this.machine = cfg.machine || this.machine;
      this.distro = cfg.distro || this.distro;
      this.redirect = cfg.redirect_local === true;
    } catch { /* defaults */ }
    if (shared(WSL_MACHINE_KEY) !== this.machine) setShared(WSL_MACHINE_KEY, this.machine);
  }

  state() {
    return machines().find((x) => x.name === this.machine)?.layout ?? "missing";
  }

  // The row's state: the machine's, or while it doesn't exist yet, the setup's.
  rowState() {
    const state = this.state();
    if (state !== "missing") return state;
    const phase = shared(WSL_SETUP_KEY)?.phase;
    return phase === "running" ? "settingUp" : phase === "failed" ? "setupFailed" : state;
  }

  // While benni-settings says a setup runs (or once at start), its terminal tells how it went.
  followSetup(cx) {
    if (!this.followingSetup && shared(WSL_SETUP_KEY)?.phase !== "running") return;
    this.followingSetup = false;
    cx.spawn(async (cx) => {
      const got = await hc(["get", WSL_SETUP_TERMINAL]).catch(() => null);
      let terminal = null;
      try { terminal = got?.code === 0 ? JSON.parse(got.stdout) : null; } catch {}
      if (!terminal) {
        if (shared(WSL_SETUP_KEY)?.phase === "running" && Date.now() - (shared(WSL_SETUP_KEY)?.at ?? 0) > 30000) {
          setShared(WSL_SETUP_KEY, { phase: "failed", error: "setup-wsl.ps1 didn't start" });
        }
        return;
      }
      if (terminal.state === "live") {
        if (shared(WSL_SETUP_KEY)?.phase !== "running") setShared(WSL_SETUP_KEY, { phase: "running", at: Date.now() });
        return;
      }
      if (shared(WSL_SETUP_KEY)?.phase !== "running") return;
      if (terminal.exit_code === 0) {
        await this.readConfig();
        setShared(WSL_SETUP_KEY, { phase: "done" });
        this.distroAsked = false;
      } else {
        const output = await hc(["read", WSL_SETUP_TERMINAL]).catch(() => null);
        setShared(WSL_SETUP_KEY, { phase: "failed", error: setupFailure(output?.stdout ?? "") });
      }
      cx.notify();
    });
  }

  // The keepalive, and while the machine is offline a reconnect every NUDGE_EVERY. Off: the keepalive ends.
  health(cx) {
    if (!wslOptionOn()) { this.stopKeepAlive(); return; }
    if (!this.configRead) return;
    this.followSetup(cx);
    if (this.state() === "missing") return;
    this.askDefaultDistro(cx);
    this.keepAlive();
    if (this.state() === "unavailable") this.wake(cx, false);
    else if (this.why) { this.why = null; cx.notify(); }
  }

  // Asked once the option is on: a Mac or Linux Herdr has no wsl.exe.
  askDefaultDistro(cx) {
    if (this.distro || this.distroAsked) return;
    this.distroAsked = true;
    cx.spawn(async (cx) => { this.distro = await defaultDistro(); cx.notify(); });
  }

  keepAliveRunning() {
    return terminals().some((t) => t.name === KEEPALIVE && t.state === "live");
  }

  keepAlive() {
    if (this.keepAliveRunning()) return;
    // One launch at a time: terminals() lists the new one only once hc has started it.
    if (Date.now() - this.launched < 10000) return;
    this.launched = Date.now();
    hc(["run", "--bg", "--no-parent", "--no-notify", "--rm", "--name", KEEPALIVE,
      "--label", "wsl.role=keepalive",
      "wsl.exe", ...(this.distro ? ["-d", this.distro] : []), "--", "sleep", "infinity"]).catch(() => {});
  }

  stopKeepAlive() {
    if (this.keepAliveRunning()) hc(["kill", KEEPALIVE]).catch(() => {});
  }

  // Start the distro if it's down, then make hc dial the machine now instead of at its
  // next retry (a no-op command there: `hc machine login` needs a terminal); remember
  // why it's offline for the tooltip. now: asked for (a click).
  wake(cx, now) {
    const t = Date.now();
    if (!now && t - this.lastNudge < NUDGE_EVERY) return;
    this.lastNudge = t;
    this.keepAlive();
    cx.spawn(async (cx) => {
      try {
        await hc(["exec", "--on", this.machine, "true"]);
        const r = await hc(["machine", "ls", "--json"]);
        const m = (JSON.parse(r.stdout).machines ?? []).find((x) => x.name === this.machine);
        this.why = m && m.state !== "connected" ? (m.why || m.state.replace(/_/g, " ")) : null;
      } catch (e) { this.why = String(e?.message ?? e); }
      cx.notify();
    });
  }

  // redirect_local: a new space on this computer that is still a bare shell after
  // REDIRECT_AFTER (not an agent, nothing run in it) is replaced by a WSL space.
  watchLocal(cx) {
    for (const s of spaces()) {
      if (this.seen.has(s.id)) continue;
      this.seen.add(s.id);
      if (!wslOptionOn() || !this.redirect || s.machine || this.state() !== "ready") continue;
      cx.timer.after(REDIRECT_AFTER, () => {
        // WSL may have dropped, or the option gone off, meanwhile: then the local space stays.
        if (!wslOptionOn() || this.state() !== "ready") return;
        const now = spaces().find((x) => x.id === s.id);
        if (!now || now.tabs.length !== 1) return;
        const ps = panes().filter((p) => p.tab === now.tabs[0].id);
        const bare = ps.length === 1 && ps[0].terminal && ps[0].program?.key === "shell" && !ps[0].status;
        if (!bare) return;
        run("space.new", { machine: this.machine });
        run("space.close", { id: now.id, confirmed: true });
      });
    }
  }

  newSpace() {
    run("space.new", { machine: this.machine });
  }

  render() {
    const t = theme();
    const root = h_flex().id("wsl-root").size_full().items_center().text_size(12.5).text_color(t.muted)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); });
    if (!wslOptionOn()) return root;
    const state = this.rowState();
    // A state this version doesn't know (a newer Herdr) shows as itself.
    const s = STATE[state] ?? { word: String(state).replace(/_/g, " "), color: (t) => t.dim };
    const ready = state === "ready";
    const offline = state === "unavailable";
    // Connected, the row opens a space; offline, it wakes WSL and reconnects.
    const act = (_e, cx) => (ready ? this.newSpace() : offline ? this.wake(cx, true) : null);
    const tip = ready ? "New WSL space" : offline ? `Offline: ${this.why ?? "WSL isn't reachable"}. Click to reconnect.`
      : state === "loading" ? "Connecting to WSL…"
      : state === "settingUp" ? "Préparation de WSL (sshd, clé, machine Herdr)…"
      : state === "setupFailed" ? `Préparation échouée : ${shared(WSL_SETUP_KEY)?.error ?? ""}. Réessaie dans Réglages › WSL.`
      : state === "missing" ? "Prépare WSL dans Réglages › WSL"
      : `WSL is ${s.word}`;
    const dot = div().size(7).rounded(4).bg(s.color(t));
    if (this.width < RAIL_WIDTH) {
      return root.justify_center().child(div().id("wsl-act").p(6).rounded(6).tooltip(tip)
        .hover((st) => st.bg(t.hover)).on_click(act).child(dot));
    }
    return root.px(14).gap(8)
      .child(dot)
      .child(div().text_color(t.foreground).child("WSL"))
      .child(div().id("wsl-state").flex_1().truncate().text_color(offline || state === "setupFailed" ? t.blocked : t.dim).tooltip(tip)
        .when(offline, (el) => el.cursor_pointer().on_click(act))
        .child(this.distro ? `${this.distro} · ${s.word}` : s.word))
      .when(ready || offline, (el) => el.child(div().id("wsl-act").px(6).rounded(4).text_size(15).text_color(t.muted)
        .tooltip(tip)
        .hover((st) => st.bg(t.hover).text_color(t.foreground))
        .on_click(act).child(ready ? "+" : "↻")));
  }
}

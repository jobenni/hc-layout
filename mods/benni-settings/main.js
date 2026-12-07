// The layout's own settings, opened as a dialog from the tab bar's gear.
// Sections on the left: Workspaces (groups of spaces above the Spaces list), WSL and Mise à jour.
// Workspaces live in each machine's benni/workspaces.json (see workspaces-store.js), which benni-spaces
// draws from its cache; a space with no workspace (or a deleted one's) is in the default one.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, machines, props, closeOverlay, theme, shared, setShared, exec, hc, run, readTextFile, writeTextFile, appHome, checking, notify, window } from "herdr";
import { machineOfKey } from "./machine-files.js";
import { DEFAULT_WORKSPACE, WORKSPACES_CACHE_KEY, readWorkspaces, workspacesState, workspaceOfSpace, changeWorkspaces, syncWorkspaces } from "./workspaces-store.js";

// The layout's update check, repeated in benni-spaces and benni-settings (Herdr refuses imports between mods).
// install.sh records the commit it installed in <appHome>/hc-layout.json; shared("benni.update") = { installed, latest }.
// The channel (shared("benni.channel")) picks the branch: Stable follows main, Canary the work in progress.
const LAYOUT_REPO = "https://github.com/jobenni/hc-layout.git";
const UPDATE_KEY = "benni.update";
const CHANNEL_KEY = "benni.channel";
const CHANNEL_BRANCHES = { stable: "main", canary: "canary" };

const chosenChannel = () => (shared(CHANNEL_KEY) === "canary" ? "canary" : "stable");
const chosenBranch = () => CHANNEL_BRANCHES[chosenChannel()];

async function readInstalledCommit() {
  const text = await readTextFile(`${appHome()}/hc-layout.json`);
  try { return JSON.parse(text ?? "")?.commit || null; } catch { return null; }
}

async function readLatestCommit(branch) {
  const result = await exec("git", ["ls-remote", LAYOUT_REPO, `refs/heads/${branch}`], { timeout: 20000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || "GitHub ne répond pas");
  const commit = result.stdout.split(/\s/)[0];
  if (!commit) throw new Error(`la branche ${branch} n'existe pas sur GitHub`);
  return commit;
}

// Réglages › WSL, repeated in benni-spaces and benni-wsl: on (and only on Windows), the sidebar's WSL row
// (layout block "wsl", mod benni-wsl) shows and keeps the distro up, and new spaces go to WSL. Turning it on
// with no WSL machine yet starts benni-wsl's setup-wsl.ps1 as the hc terminal `wsl-setup`; benni-wsl follows it.
const WSL_OPTION_KEY = "benni.wsl";
const WSL_SETUP_KEY = "benni.wsl.setup"; // { phase: "running" | "failed" | "done", error, at }
const WSL_SETUP_TERMINAL = "wsl-setup";
const WSL_BLOCK_ID = "wsl";
const WSL_KEEPALIVE = "wsl-keepalive";
const wslConfigPath = () => `${appHome()}/benni/wsl.json`;
const onWindows = () => window()?.platform === "windows";

// powershell.exe (Windows PowerShell 5.1, always there) runs it as an hc terminal: an exec child would die
// with a mod reload, and installing sshd can take minutes. Machine, port and distro come from benni/wsl.json.
function wslSetupCommand(config) {
  return ["run", "--bg", "--no-parent", "--no-notify", "--name", WSL_SETUP_TERMINAL, "--",
    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/benni-wsl/setup-wsl.ps1`,
    "-Yes", "-ConfigFile", wslConfigPath(),
    ...(config.machine ? ["-Machine", String(config.machine)] : []),
    ...(config.port ? ["-Port", String(config.port)] : []),
    ...(config.distro ? ["-Distro", String(config.distro)] : [])];
}

// benni-spaces names the machine whose workspace tab was right-clicked here.
const SETTINGS_MACHINE_KEY = "benni.settings.machine";
const SECTIONS = [
  { id: "workspaces", label: "Workspaces", icon: "mods/workspace-chrome/layers.svg" },
  { id: "wsl", label: "WSL", icon: "mods/workspace-chrome/terminal.svg" },
  { id: "update", label: "Mise à jour", icon: "mods/git-graph/icons/refresh.svg" },
];

// install.sh replaces this mod, and Herdr's reload kills the children of its exec: the install runs detached
// and logs to <appHome>/hc-layout-install.log, between an "install-start <epoch s>" and an "install-exit <code>" line.
const INSTALL_FROM_GITHUB = [
  'echo "install-start $(date +%s)"',
  'source=$(mktemp -d)',
  'trap \'status=$?; rm -rf "$source"; echo "install-exit $status"\' EXIT',
  'set -e',
  'git clone --depth 1 --quiet --branch "$2" "$1" "$source"',
  'HERDR_APP_HOME="$3" bash "$source/install.sh"',
].join("\n");
const START_DETACHED = 'nohup bash -c "$0" bash "$@" >"$3/hc-layout-install.log" 2>&1 </dev/null &';
const INSTALL_POLL_INTERVAL = 1000;
const INSTALL_GIVE_UP_AFTER = 10 * 60;

const installLogPath = () => `${appHome()}/hc-layout-install.log`;

// Windows has no nohup, and its bare bash is WSL's: there update-windows.ps1 does the same as an hc terminal,
// which outlives the reload. Its old log is replaced first, so the poll never reads the previous run's exit.
const WINDOWS_INSTALL_TERMINAL = "layout-install";

async function startInstallOnWindows(branch) {
  const logPath = installLogPath();
  await writeTextFile(logPath, `install-start ${Math.floor(Date.now() / 1000)}\n`, await readTextFile(logPath));
  await hc(["rm", WINDOWS_INSTALL_TERMINAL]).catch(() => {});
  return hc(["run", "--bg", "--no-parent", "--no-notify", "--name", WINDOWS_INSTALL_TERMINAL, "--",
    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/benni-settings/update-windows.ps1`,
    "-Repo", LAYOUT_REPO, "-Branch", branch, "-AppHome", appHome(), "-LogFile", logPath]);
}

const startInstall = (branch) => onWindows()
  ? startInstallOnWindows(branch)
  : exec("bash", ["-c", START_DETACHED, INSTALL_FROM_GITHUB, LAYOUT_REPO, branch, appHome()]);

function parseInstallLog(text) {
  const startedAt = Number(/^install-start (\d+)$/m.exec(text ?? "")?.[1] ?? 0);
  const exitMatch = /^install-exit (\d+)$/m.exec(text ?? "");
  const lastLines = (text ?? "").replace(/\x1b\[[0-9;]*m/g, "").split("\n")
    .filter((line) => line && !line.startsWith("install-")).slice(-4).join("\n");
  const running = !exitMatch && Date.now() / 1000 - startedAt < INSTALL_GIVE_UP_AFTER;
  return { running, exitCode: exitMatch ? Number(exitMatch[1]) : null, lastLines };
}

const shortCommit = (commit) => commit ? commit.slice(0, 7) : "inconnue";

function newWorkspaceId(list) {
  for (let n = 1; ; n++) if (!list.some((w) => w.id === `ws${n}`)) return `ws${n}`;
}

export default class Settings extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    const lastCheck = shared(UPDATE_KEY);
    this.section = lastCheck?.installed && lastCheck.latest && lastCheck.installed !== lastCheck.latest ? "update" : SECTIONS[0].id;
    this.renaming = null; // workspace id whose name is being edited
    this.deleting = null; // workspace id waiting for its confirmation
    this.addInput = InputState.new({ placeholder: "Nouveau workspace (ex. Perso)" });
    this.addInput.on("submit", (_e, cx) => this.addWorkspace(cx));
    this.renameInput = InputState.new({});
    this.renameInput.on("submit", (_e, cx) => this.finishRename(cx));
    this.update = { phase: "checking", branch: chosenBranch(), installed: null, latest: null, error: "" };
    this.machine = machineOfKey(shared(SETTINGS_MACHINE_KEY) ?? ""); // whose workspaces the section edits: null is this computer
    setShared(SETTINGS_MACHINE_KEY, null);
    this.machineList = []; // hc machine ls, without temporary machines
    this.saveError = "";
    this.wslConfig = { machine: "wsl" }; // benni/wsl.json, written by setup-wsl.ps1
    this.handle.focus();
    if (checking()) return;
    this.reloadWorkspaces(cx);
    this.listMachines(cx);
    this.readWslConfig(cx);
    this.checkForUpdate(cx);
    this.resumeRunningInstall(cx);
  }

  // After the install reloads this mod, the new dialog picks up where the old one was.
  resumeRunningInstall(cx) {
    cx.spawn(async (cx) => {
      if (!parseInstallLog(await readTextFile(installLogPath())).running) return;
      this.update = { ...this.update, phase: "installing", error: "" };
      this.followInstall(cx);
      cx.notify();
    });
  }

  // phase: checking, current, outdated, unknown (no record of the installed commit), error, installing, failed.
  checkForUpdate(cx) {
    const branch = chosenBranch();
    this.update = { ...this.update, phase: "checking", branch, latest: null, error: "" };
    cx.spawn(async (cx) => {
      try {
        const [installed, latest] = await Promise.all([readInstalledCommit(), readLatestCommit(branch)]);
        if (branch !== chosenBranch()) return;
        const phase = !installed ? "unknown" : installed === latest ? "current" : "outdated";
        this.update = { phase, branch, installed, latest, error: "" };
        setShared(UPDATE_KEY, { installed, latest });
      } catch (error) {
        if (branch !== chosenBranch()) return;
        this.update = { ...this.update, phase: "error", error: String(error?.message ?? error) };
        setShared(UPDATE_KEY, null);
      }
      cx.notify();
    });
  }

  // install.sh replaces this mod too, so Herdr may reload the dialog before the result shows.
  installUpdate(cx) {
    this.update = { ...this.update, phase: "installing", error: "" };
    cx.notify();
    cx.spawn(async (cx) => {
      const result = await startInstall(this.update.branch)
        .catch((error) => ({ code: -1, stdout: "", stderr: String(error?.message ?? error) }));
      if (result.code === 0) this.followInstall(cx);
      else this.update = { ...this.update, phase: "failed", error: result.stderr.trim() || `lancement impossible (code ${result.code})` };
      cx.notify();
    });
  }

  followInstall(cx) {
    this.installPoll?.cancel();
    this.installPoll = cx.timer.every(INSTALL_POLL_INTERVAL, (cx) => this.checkInstallLog(cx));
  }

  checkInstallLog(cx) {
    cx.spawn(async (cx) => {
      const run = parseInstallLog(await readTextFile(installLogPath()));
      if (run.running || !this.installPoll) return;
      this.installPoll.cancel();
      this.installPoll = null;
      if (run.exitCode === 0) {
        const installed = await readInstalledCommit();
        notify({ title: "Layout mis à jour", body: `Version ${shortCommit(installed)} installée.`, level: "success" });
        this.checkForUpdate(cx);
      } else {
        const reason = run.exitCode === null ? "l'installation s'est arrêtée sans finir" : `install.sh a échoué (code ${run.exitCode})`;
        this.update = { ...this.update, phase: "failed", error: run.lastLines || reason };
      }
      cx.notify();
    });
  }

  chooseChannel(channel, cx) {
    if (channel === chosenChannel() || this.update.phase === "installing") return;
    setShared(CHANNEL_KEY, channel);
    this.checkForUpdate(cx);
    cx.notify();
  }

  reloadWorkspaces(cx) {
    const machine = this.machine;
    cx.spawn(async (cx) => { await syncWorkspaces(machine); cx.notify(); });
  }

  listMachines(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) this.machineList = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
      } catch {}
      cx.notify();
    });
  }

  // This computer first, then every machine by name: those hc knows and those already read.
  machineChoices() {
    const names = new Set([...this.machineList.map((m) => m.name), ...Object.keys(shared(WORKSPACES_CACHE_KEY) ?? {}).filter(Boolean)]);
    if (this.machine) names.add(this.machine);
    return [null, ...[...names].sort()];
  }

  chooseMachine(machine, cx) {
    if (machine === this.machine) return;
    this.machine = machine;
    this.renaming = null;
    this.deleting = null;
    this.saveError = "";
    this.reloadWorkspaces(cx);
    cx.notify();
  }

  // Another machine is edited only while connected; otherwise its last known copy shows, read only.
  machineReach(machine) {
    if (!machine) return { writable: true, why: "" };
    const layout = machines().find((m) => m.name === machine)?.layout;
    const state = this.machineList.find((m) => m.name === machine)?.state;
    if (layout === "ready") return { writable: true, why: "" };
    const why = layout === "loading" ? "en chargement" : state && state !== "connected" ? state.replace(/_/g, " ") : "injoignable";
    return { writable: false, why };
  }

  // Every edit reads the machine's file again and writes it only if nobody changed it meanwhile.
  editWorkspaces(change, cx) {
    const machine = this.machine;
    if (!this.machineReach(machine).writable) return;
    this.saveError = "";
    cx.spawn(async (cx) => {
      try { await changeWorkspaces(machine, change); }
      catch (error) { this.saveError = `Enregistrement impossible : ${error?.message ?? error}`; }
      cx.notify();
    });
    cx.notify();
  }

  addWorkspace(cx) {
    const name = this.addInput.value().trim();
    if (!name) return;
    this.editWorkspaces((store) => { store.list.push({ id: newWorkspaceId(store.list), name }); }, cx);
    this.addInput.set_value("");
  }

  startRename(w, cx) {
    if (!this.machineReach(this.machine).writable) return;
    this.renaming = w.id;
    this.deleting = null;
    this.renameInput.set_value(w.name);
    this.renameInput.set_selected_range({ start: 0, end: w.name.length });
    this.renameInput.focus();
    cx.notify();
  }

  finishRename(cx) {
    const name = this.renameInput.value().trim();
    const id = this.renaming;
    const current = readWorkspaces(this.machine).list.find((k) => k.id === id);
    if (current && name && name !== current.name) {
      this.editWorkspaces((store) => { const w = store.list.find((k) => k.id === id); if (w) w.name = name; }, cx);
    }
    this.renaming = null;
    this.handle.focus();
    cx.notify();
  }

  // Its spaces go back to the default workspace (normalizeWorkspaces recreates it if it's gone).
  deleteWorkspace(id, cx) {
    this.editWorkspaces((store) => {
      store.list = store.list.filter((w) => w.id !== id);
      for (const [space, ws] of Object.entries(store.of)) if (ws === id) delete store.of[space];
    }, cx);
    this.deleting = null;
  }

  moveWorkspace(id, by, cx) {
    this.editWorkspaces((store) => {
      const from = store.list.findIndex((w) => w.id === id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= store.list.length) return;
      store.list.splice(to, 0, store.list.splice(from, 1)[0]);
    }, cx);
  }

  async readWslConfig(cx) {
    try { this.wslConfig = { machine: "wsl", ...JSON.parse((await readTextFile(wslConfigPath())) ?? "{}") }; } catch {}
    cx?.notify();
  }

  // On: the row shows, and with no WSL machine yet WSL is prepared. Off: the row hides and the keepalive ends
  // (the hidden row's timers stop it too, but the row may never have run). The machine and sshd stay.
  setWslOption(on, cx) {
    setShared(WSL_OPTION_KEY, on);
    run(on ? "layout.show" : "layout.hide", { id: WSL_BLOCK_ID });
    if (!on) hc(["kill", WSL_KEEPALIVE]).catch(() => {});
    if (on) {
      cx.spawn(async (cx) => {
        await this.readWslConfig();
        const listed = await hc(["machine", "ls", "--json"]).catch(() => null);
        let known = false;
        try { known = (JSON.parse(listed.stdout).machines ?? []).some((m) => m.name === this.wslConfig.machine); } catch {}
        if (!known) this.startWslSetup(cx);
        cx.notify();
      });
    }
    cx.notify();
  }

  // Idempotent: steps already done are skipped. A finished run's terminal is removed first, its name reused.
  startWslSetup(cx) {
    if (shared(WSL_SETUP_KEY)?.phase === "running") return;
    setShared(WSL_SETUP_KEY, { phase: "running", at: Date.now() });
    cx.spawn(async (cx) => {
      await this.readWslConfig();
      await hc(["rm", WSL_SETUP_TERMINAL]).catch(() => {});
      const started = await hc(wslSetupCommand(this.wslConfig))
        .catch((error) => ({ code: -1, stderr: String(error?.message ?? error) }));
      if (started.code !== 0) setShared(WSL_SETUP_KEY, { phase: "failed", error: started.stderr?.trim() || `hc run a échoué (code ${started.code})` });
      cx.notify();
    });
  }

  setEnabled(enabled, cx) {
    this.editWorkspaces((store) => { store.enabled = enabled; }, cx);
  }

  key(e, cx) {
    if (e.key !== "escape") return;
    if (this.renaming) { this.renaming = null; this.handle.focus(); }
    else if (this.deleting) this.deleting = null;
    else closeOverlay(props().overlay);
    cx.stop_propagation();
    cx.notify();
  }

  iconButton(id, icon, tooltip, t, action, { disabled = false, danger = false } = {}) {
    return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(6)
      .text_color(disabled ? t.dim + "66" : t.dim).tooltip(tooltip)
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(danger ? t.blocked : t.foreground)).on_click(action))
      .child(typeof icon === "string" && icon.endsWith(".svg") ? svg(icon).size(14) : icon);
  }

  textButton(id, label, primary, t, action) {
    return h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(7).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).font_medium()
      .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action).child(label);
  }

  toggle(id, on, t, action) {
    return h_flex().id(id).w(34).h(20).p(2).flex_none().rounded(10).cursor_pointer()
      .bg(on ? t.accent : t.input).when(on, (el) => el.justify_end())
      .on_click(action)
      .child(div().size(16).rounded(8).bg("#ffffff"));
  }

  workspaceRow(w, index, store, counts, t) {
    const isDefault = w.id === DEFAULT_WORKSPACE.id;
    const count = counts.get(w.id) ?? 0;
    const row = h_flex().id(`ws-${w.id}`).h(38).px(10).gap(8).items_center().rounded(8).border_1().border_color(t.border).bg(t.surface);
    if (this.deleting === w.id) {
      const where = store.list.find((k) => k.id === DEFAULT_WORKSPACE.id)?.name ?? DEFAULT_WORKSPACE.name;
      const detail = count ? `Ses ${count} space${count > 1 ? "s" : ""} iront dans « ${where} ».` : "Il ne contient aucun space.";
      return row.border_color(t.blocked + "66").bg(t.blocked + "12")
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(`Supprimer « ${w.name} » ? ${detail}`))
        .child(this.textButton(`ws-delete-cancel-${w.id}`, "Annuler", false, t, (_e, cx) => { this.deleting = null; cx.notify(); }))
        .child(this.textButton(`ws-delete-yes-${w.id}`, "Supprimer", true, t, (_e, cx) => this.deleteWorkspace(w.id, cx)));
    }
    const name = this.renaming === w.id
      ? Input.new(this.renameInput).flex_1().h(28).px(8).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(12.5).text_color(t.foreground)
      : div().id(`ws-name-${w.id}`).flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).cursor_pointer()
        .on_click((e, cx) => { if (e.click_count === 2) this.startRename(w, cx); }).child(w.name);
    return row
      .child(name)
      .when(isDefault, (el) => el.child(div().flex_none().px(6).h(18).rounded(4).bg(t.raised).text_size(10.5).text_color(t.muted).flex().items_center().child("par défaut")))
      .child(div().flex_none().w(64).text_size(11.5).text_color(t.dim).child(`${count} space${count > 1 ? "s" : ""}`))
      .child(this.iconButton(`ws-up-${w.id}`, "↑", "Monter", t, (_e, cx) => this.moveWorkspace(w.id, -1, cx), { disabled: index === 0 }))
      .child(this.iconButton(`ws-down-${w.id}`, "↓", "Descendre", t, (_e, cx) => this.moveWorkspace(w.id, 1, cx), { disabled: index === store.list.length - 1 }))
      .child(this.renaming === w.id
        ? this.iconButton(`ws-rename-ok-${w.id}`, "✓", "Valider", t, (_e, cx) => this.finishRename(cx))
        : this.iconButton(`ws-rename-${w.id}`, "✎", "Renommer", t, (_e, cx) => this.startRename(w, cx)))
      .child(this.iconButton(`ws-delete-${w.id}`, "mods/git-graph/icons/trash.svg",
        isDefault ? "Le workspace par défaut accueille les spaces sans workspace : il ne se supprime pas" : "Supprimer",
        t, (_e, cx) => { this.deleting = w.id; this.renaming = null; cx.notify(); }, { disabled: isDefault || !this.machineReach(this.machine).writable, danger: true }));
  }

  workspacesSection(t) {
    const store = readWorkspaces(this.machine);
    const counts = new Map();
    for (const s of spaces().filter((k) => (k.machine ?? null) === this.machine)) {
      const ws = workspaceOfSpace(store, s.id);
      counts.set(ws, (counts.get(ws) ?? 0) + 1);
    }
    const { writable, why } = this.machineReach(this.machine);
    const { state, error } = workspacesState(this.machine);
    const notice = !writable
      ? `${this.machine} : ${why}. ${state === "unknown" ? "Ses workspaces n'ont jamais été lus." : "Dernière copie connue, en lecture seule."}`
      : state === "offline" ? `Lecture impossible : ${error}` : "";
    return v_flex().gap(14)
      .child(this.machinePicker(t))
      .when(Boolean(notice), (el) => el.child(div().w_full().px(10).py(6).rounded(7).bg(t.blocked + "12").border_1().border_color(t.blocked + "55")
        .text_size(11.5).text_color(t.blocked).child(notice)))
      .child(h_flex().gap(12).items_center().when(!writable, (el) => el.opacity(0.5))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(13).font_medium().text_color(t.foreground).child("Utiliser les workspaces"))
          .child(div().w_full().text_size(11.5).text_color(t.muted).child("Regroupe les spaces de la barre latérale (travail, perso…). Glisse un space sur un workspace pour l'y ranger.")))
        .child(this.toggle("ws-enabled", store.enabled, t, (_e, cx) => this.setEnabled(!store.enabled, cx))))
      .child(v_flex().gap(6).when(!store.enabled || !writable, (el) => el.opacity(0.5))
        .children(store.list.map((w, i) => this.workspaceRow(w, i, store, counts, t))))
      .child(h_flex().gap(8).items_center().when(!store.enabled || !writable, (el) => el.opacity(0.5))
        .child(Input.new(this.addInput).flex_1().h(30).px(10).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
        .child(this.textButton("ws-add", "Ajouter", true, t, (_e, cx) => this.addWorkspace(cx))))
      .when(Boolean(this.saveError), (el) => el.child(div().text_size(12).text_color(t.blocked).child(this.saveError)));
  }

  // "Cet ordinateur", then each machine: whose workspaces the section shows and edits.
  machinePicker(t) {
    const chip = (machine) => {
      const chosen = machine === this.machine;
      const { writable } = this.machineReach(machine);
      return h_flex().id(`ws-machine-${machine ?? "local"}`).h(26).px(10).gap(6).flex_none().items_center().rounded(6).border_1()
        .border_color(chosen ? t.accent : t.border).bg(chosen ? t.selected : t.surface)
        .text_size(12).text_color(chosen ? t.foreground : t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.chooseMachine(machine, cx))
        .child(svg(`mods/workspace-chrome/${machine ? "server" : "monitor"}.svg`).size(12).flex_none())
        .child(machine ?? "Cet ordinateur")
        .when(Boolean(machine), (el) => el.child(div().size(6).rounded(3).flex_none().bg(writable ? t.ansi2 : t.dim)));
    };
    return h_flex().gap(4).flex_wrap().children(this.machineChoices().map(chip));
  }

  wslSection(t) {
    const available = onWindows();
    const on = available && shared(WSL_OPTION_KEY) === true;
    const name = this.wslConfig.machine;
    const machine = machines().find((m) => m.name === name);
    const setup = shared(WSL_SETUP_KEY);
    const running = setup?.phase === "running";
    const state = running ? ["Préparation de WSL… (installer sshd peut prendre quelques minutes)", t.muted]
      : setup?.phase === "failed" ? [`Préparation échouée : ${setup.error}`, t.blocked]
      : machine ? [`Machine ${name} : ${machine.layout === "ready" ? "connectée" : machine.layout === "loading" ? "en connexion" : "hors ligne"}.`, t.dim]
      : [`Machine ${name} absente.`, t.dim];
    const port = this.wslConfig.port ?? 2222;
    const prepares = [
      `un serveur OpenSSH dans la distribution${this.wslConfig.distro ? ` ${this.wslConfig.distro}` : " par défaut"}, installé en root, sur 127.0.0.1:${port} seulement et par clé seulement ;`,
      "la clé ~/.ssh/herdr_wsl_ed25519, sans phrase de passe (Herdr se connecte seul), acceptée depuis ce PC seulement ;",
      `une entrée « Host ${name} » dans ~/.ssh/config et la machine Herdr ${name}.`,
    ];
    return v_flex().gap(14)
      .when(!available, (el) => el.child(div().w_full().px(10).py(6).rounded(7).bg(t.raised).border_1().border_color(t.border)
        .text_size(11.5).text_color(t.muted).child("WSL n'existe que sous Windows : l'option est inactive sur cet ordinateur.")))
      .child(h_flex().gap(12).items_center().when(!available, (el) => el.opacity(0.5))
        .child(v_flex().flex_1().min_w(0).gap(3)
          .child(div().text_size(13).font_medium().text_color(t.foreground).child("Travailler dans WSL"))
          .child(div().w_full().text_size(11.5).text_color(t.muted)
            .child("Ajoute une ligne WSL en bas de la barre latérale (état de la connexion, nouveau space, reconnexion), garde la distribution allumée, masque « This computer » tant qu'il n'a aucun space et envoie le + des Spaces vers WSL.")))
        .child(available
          ? this.toggle("wsl-enabled", on, t, (_e, cx) => this.setWslOption(!on, cx))
          : h_flex().id("wsl-enabled").w(34).h(20).p(2).flex_none().rounded(10).bg(t.input).child(div().size(16).rounded(8).bg("#ffffff"))))
      .when(on, (el) => el.child(h_flex().gap(10).items_center()
        .child(div().flex_1().min_w(0).text_size(11.5).text_color(state[1]).child(state[0]))
        .when(!running, (el) => el.child(this.textButton("wsl-setup", setup?.phase === "failed" ? "Réessayer" : "Préparer à nouveau", setup?.phase === "failed", t, (_e, cx) => this.startWslSetup(cx))))))
      .child(v_flex().gap(4).p(12).rounded(8).border_1().border_color(t.border).bg(t.surface)
        .child(div().text_size(12).font_medium().text_color(t.foreground).child("À l'activation, si la machine n'existe pas, Herdr prépare :"))
        .children(prepares.map((line) => div().w_full().text_size(11.5).text_color(t.muted).child(`· ${line}`)))
        .child(div().w_full().pt(4).text_size(11.5).text_color(t.dim)
          .child("Autre port, distribution ou nom : port, distro, machine dans benni/wsl.json, puis « Préparer à nouveau ». Pour remplacer les spaces PowerShell nus par des spaces WSL : \"redirect_local\": true dans ce fichier.")));
  }

  channelChoice(channel, title, detail, t) {
    const chosen = chosenChannel() === channel;
    const locked = this.update.phase === "installing";
    return v_flex().id(`channel-${channel}`).flex_1().min_w(0).gap(3).p(10).rounded(8).border_1()
      .border_color(chosen ? t.accent : t.border).bg(chosen ? t.selected : t.surface)
      .when(!chosen && !locked, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.chooseChannel(channel, cx)))
      .when(locked && !chosen, (el) => el.opacity(0.5))
      .child(h_flex().gap(6).items_center()
        .child(div().text_size(13).font_medium().text_color(t.foreground).child(title))
        .child(div().text_size(11).text_color(t.dim).child(CHANNEL_BRANCHES[channel])))
      .child(div().w_full().text_size(11.5).text_color(t.muted).child(detail));
  }

  updateSection(t) {
    const { phase, branch, installed, latest, error } = this.update;
    const status = {
      checking: ["Recherche d'une nouvelle version…", t.muted],
      current: ["Le layout est à jour.", t.foreground],
      outdated: ["Une nouvelle version est disponible.", t.accent],
      unknown: ["Version installée inconnue : la mise à jour installera la dernière.", t.foreground],
      error: [`Vérification impossible : ${error}`, t.blocked],
      installing: ["Installation en cours…", t.muted],
      failed: [`Échec de la mise à jour : ${error}`, t.blocked],
    }[phase];
    const canInstall = ["outdated", "unknown", "failed"].includes(phase);
    const canCheck = ["current", "error", "unknown", "outdated", "failed"].includes(phase);
    return v_flex().gap(14)
      .child(h_flex().gap(8).items_stretch()
        .child(this.channelChoice("stable", "Stable", "Les fonctionnalités terminées.", t))
        .child(this.channelChoice("canary", "Canary", "Les modifications en cours, dès qu'elles sont poussées. Peut casser.", t)))
      .child(div().w_full().text_size(11.5).text_color(t.muted)
        .child(`Compare le layout installé à la branche ${branch} de ${LAYOUT_REPO.replace("https://", "")}. La mise à jour remplace le layout et ses mods ; les anciennes versions sont gardées dans backups/.`))
      .child(v_flex().gap(4).p(12).rounded(8).border_1().border_color(t.border).bg(t.surface)
        .child(div().text_size(13).font_medium().text_color(status[1]).child(status[0]))
        .child(div().text_size(11.5).text_color(t.dim).child(`Installée : ${shortCommit(installed)} · Dernière : ${shortCommit(latest)}`)))
      .child(h_flex().gap(8)
        .when(canInstall, (el) => el.child(this.textButton("update-install", "Mettre à jour", true, t, (_e, cx) => this.installUpdate(cx))))
        .when(canCheck, (el) => el.child(this.textButton("update-check", "Vérifier", false, t, (_e, cx) => { this.checkForUpdate(cx); cx.notify(); }))));
  }

  render() {
    const t = theme();
    const nav = SECTIONS.map((s) => h_flex().id(`section-${s.id}`).h(30).px(10).gap(8).items_center().rounded(7)
      .text_size(12.5).cursor_pointer()
      .bg(this.section === s.id ? t.selected : t.popover).text_color(this.section === s.id ? t.foreground : t.muted)
      .hover((el) => el.bg(t.hover))
      .on_click((_e, cx) => { this.section = s.id; cx.notify(); })
      .child(svg(s.icon).size(14)).child(div().flex_1().child(s.label))
      .when(s.id === "update" && this.update.phase === "outdated", (el) => el.child(div().size(6).rounded(3).bg(t.accent))));
    const current = SECTIONS.find((s) => s.id === this.section);
    return h_flex().id("settings").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(v_flex().w(170).flex_none().h_full().p(10).gap(2).border_r_1().border_color(t.border)
        .child(div().px(10).pt(6).pb(10).text_size(11.5).text_color(t.dim).child("Réglages"))
        .children(nav))
      .child(v_flex().flex_1().min_w(0).h_full()
        .child(h_flex().px(20).pt(18).pb(14).items_center()
          .child(div().flex_1().text_size(15).font_semibold().child(current.label))
          .child(this.iconButton("settings-close", "mods/pane/close.svg", "Fermer (Esc)", t, () => closeOverlay(props().overlay))))
        .child(v_flex().id("settings-body").flex_1().min_h(0).px(20).pb(20).overflow_y_scrollbar()
          .when(this.section === "workspaces", (el) => el.child(this.workspacesSection(t)))
          .when(this.section === "wsl", (el) => el.child(this.wslSection(t)))
          .when(this.section === "update", (el) => el.child(this.updateSection(t)))));
  }
}

// The layout's own settings, opened as a dialog from the tab bar's gear.
// Sections on the left: Workspaces (groups of spaces above the Spaces list), Projets (what « + Claude »
// offers, see projects-editor.js), WSL and Mise à jour.
// Workspaces live in each machine's benni/workspaces.json (see workspaces-store.js), which benni-spaces
// draws from its cache; a space with no workspace (or a deleted one's) is in the default one.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, machines, props, closeOverlay, theme, shared, setShared, exec, hc, run, readTextFile, writeTextFile, appHome, checking, notify, window, pickFolder } from "herdr";
import { machineOfKey } from "./machine-files.js";
import { PROJECTS_FILE, parseProjectsFile, listedProjects, draftOf, draftProblem, saveDraft, removeProject, projectsText, repoSummary } from "./projects-editor.js";
import { DEFAULT_WORKSPACE, WORKSPACES_CACHE_KEY, readWorkspaces, workspacesState, workspaceOfSpace, changeWorkspaces, syncWorkspaces } from "./workspaces-store.js";
import { withAlpha, button, iconButton, toggle, segmented, pill, tile, notice, card, settingRow, groupLabel, emptyState, skeletonBar } from "./kit.js";

const ICONS = {
  alert: "mods/benni-settings/icons/circle-alert.svg",
  current: "mods/benni-settings/icons/circle-check.svg",
  outdated: "mods/benni-settings/icons/circle-arrow-up.svg",
  trash: "mods/benni-settings/icons/trash.svg",
  pen: "mods/benni-settings/icons/pen.svg",
  up: "mods/benni-settings/icons/arrow-up.svg",
  down: "mods/benni-settings/icons/arrow-down.svg",
  plus: "mods/benni-settings/icons/plus.svg",
  check: "mods/benni-settings/icons/check.svg",
  folder: "mods/benni-settings/icons/folder.svg",
  refresh: "mods/benni-settings/icons/refresh.svg",
  chevronRight: "mods/workspace-chrome/chevron-right.svg",
};
const SPINNER = "mods/workspace-chrome/spinner.svg";
const MONO = "JetBrains Mono";
// A workspace's or a project's letter tile, one tint per place in the list.
const markColor = (t, index) => [t.ansi4, t.ansi5, t.ansi6, t.ansi2, t.ansi3][index % 5];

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
// benni-cockpit's launch dialog names the section to open on (« Ouvrir les Réglages »: projects).
const SETTINGS_SECTION_KEY = "benni.settings.section";
const SECTIONS = [
  { id: "workspaces", label: "Workspaces", icon: "mods/workspace-chrome/layers.svg", summary: "Des groupes de spaces au-dessus de la liste des Spaces, par machine." },
  { id: "projects", label: "Projets", icon: "mods/workspace-chrome/folder.svg", summary: "Les projets que « + Claude » propose, avec le dossier du dépôt sur chaque machine." },
  { id: "wsl", label: "WSL", icon: "mods/workspace-chrome/terminal.svg", summary: "Travailler dans une distribution Linux depuis Windows." },
  { id: "update", label: "Mise à jour", icon: "mods/git-graph/icons/refresh.svg", summary: "Le layout benni et ses mods, installés depuis GitHub." },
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
    const asked = SECTIONS.find((s) => s.id === shared(SETTINGS_SECTION_KEY));
    if (asked) this.section = asked.id;
    if (!checking()) setShared(SETTINGS_SECTION_KEY, null);
    this.update = { phase: "checking", branch: chosenBranch(), installed: null, latest: null, error: "" };
    this.machine = machineOfKey(shared(SETTINGS_MACHINE_KEY) ?? ""); // whose workspaces the section edits: null is this computer
    setShared(SETTINGS_MACHINE_KEY, null);
    this.machineList = []; // hc machine ls, without temporary machines
    this.saveError = "";
    this.wslConfig = { machine: "wsl" }; // benni/wsl.json, written by setup-wsl.ps1
    this.projects = { state: "loading", text: null, json: null, error: "" }; // this computer's benni/projects.json
    this.projectForm = null; // { draft, inputs: { name, subfolder, branchPrefix, baseRef, repo: { key: InputState } }, error, saving }
    this.deletingProject = null; // project id waiting for its confirmation
    this.handle.focus();
    if (checking()) {
      this.projects = { state: "ready", text: null, json: { version: 1, projects: [{ id: "hc-layout", name: "hc-layout", repo: { "": "/Users/johan/Code/hc-layout" } }] }, error: "" };
      this.openProjectForm(null, cx);
      this.sampleProjectForm = this.projectForm;
      this.projectForm = null;
      return;
    }
    this.readProjectsFile(cx);
    this.reloadWorkspaces(cx);
    this.listMachines(cx);
    this.readWslConfig(cx);
    this.checkForUpdate(cx);
    this.resumeRunningInstall(cx);
  }

  // Herdr's last word to the closing dialog: the form's fields are freed.
  async close() {
    this.closeProjectForm();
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

  async readProjectsFile(cx) {
    try {
      const text = await readTextFile(`${appHome()}/${PROJECTS_FILE}`);
      this.projects = { state: "ready", text, json: parseProjectsFile(text), error: "" };
    } catch (error) {
      this.projects = { state: "invalid", text: null, json: null, error: String(error?.message ?? error) };
    }
    cx?.notify();
  }

  // The repo inputs: this computer, then each machine hc knows, then any other the project names.
  openProjectForm(entry, cx) {
    this.closeProjectForm();
    const draft = draftOf(entry);
    const input = (value, placeholder) => {
      const state = InputState.new({ placeholder });
      state.set_value(value);
      state.on("submit", (_e, cx) => this.saveProjectForm(cx));
      return state;
    };
    const keys = [...new Set(["", ...this.machineList.map((m) => m.name), ...Object.keys(draft.repo)])];
    this.projectForm = {
      draft,
      inputs: {
        name: input(draft.name, "Nom (ex. hc-layout)"),
        subfolder: input(draft.subfolder, "Racine du dépôt"),
        branchPrefix: input(draft.branchPrefix, "Aucun (ex. jb/)"),
        baseRef: input(draft.baseRef, "origin/HEAD"),
        repo: Object.fromEntries(keys.map((key) => [key, input(draft.repo[key] ?? "", key ? `Dossier sur ${key}` : "Dossier du dépôt")])),
      },
      error: "",
      saving: false,
    };
    this.deletingProject = null;
    this.projectForm.inputs.name.focus();
    cx.notify();
  }

  closeProjectForm() {
    const inputs = this.projectForm?.inputs;
    if (!inputs) return;
    for (const state of [inputs.name, inputs.subfolder, inputs.branchPrefix, inputs.baseRef, ...Object.values(inputs.repo)]) state.release();
    this.projectForm = null;
    this.handle.focus();
  }

  formDraft() {
    const { draft, inputs } = this.projectForm;
    return {
      ...draft,
      name: inputs.name.value(), subfolder: inputs.subfolder.value(), branchPrefix: inputs.branchPrefix.value(), baseRef: inputs.baseRef.value(),
      repo: Object.fromEntries(Object.entries(inputs.repo).map(([key, state]) => [key, state.value()])),
    };
  }

  // Every write reads the file again and replaces it only if nobody changed it meanwhile.
  changeProjectsFile(change, cx, onDone) {
    cx.spawn(async (cx) => {
      let error = "";
      try {
        const path = `${appHome()}/${PROJECTS_FILE}`;
        const text = await readTextFile(path);
        const json = change(parseProjectsFile(text));
        const written = projectsText(json);
        await writeTextFile(path, written, text);
        this.projects = { state: "ready", text: written, json, error: "" };
      } catch (failure) {
        error = String(failure?.message ?? failure);
        await this.readProjectsFile();
      }
      onDone(error);
      cx.notify();
    });
  }

  saveProjectForm(cx) {
    const form = this.projectForm;
    if (!form || form.saving) return;
    const draft = this.formDraft();
    form.error = draftProblem(draft) ?? "";
    if (form.error) return cx.notify();
    form.saving = true;
    this.changeProjectsFile((json) => saveDraft(json, draft), cx, (error) => {
      if (this.projectForm !== form) return;
      form.saving = false;
      if (error) form.error = `Enregistrement impossible : ${error}`;
      else this.closeProjectForm();
    });
    cx.notify();
  }

  deleteProject(id, cx) {
    this.deletingProject = null;
    this.changeProjectsFile((json) => removeProject(json, id), cx, (error) => { this.saveError = error ? `Suppression impossible : ${error}` : ""; });
    cx.notify();
  }

  chooseRepoFolder(key, cx) {
    const state = this.projectForm?.inputs.repo[key];
    if (!state || checking()) return;
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Choisir" }).catch(() => null);
      if (folder && this.projectForm?.inputs.repo[key] === state) state.set_value(folder);
      cx.notify();
    });
  }

  setEnabled(enabled, cx) {
    this.editWorkspaces((store) => { store.enabled = enabled; }, cx);
  }

  key(e, cx) {
    if (e.key !== "escape") return;
    if (this.projectForm) this.closeProjectForm();
    else if (this.deletingProject) this.deletingProject = null;
    else if (this.renaming) { this.renaming = null; this.handle.focus(); }
    else if (this.deleting) this.deleting = null;
    else closeOverlay(props().overlay);
    cx.stop_propagation();
    cx.notify();
  }

  // --- Drawing ---------------------------------------------------------------------------------

  workspaceRow(w, index, store, counts, writable, t) {
    const isDefault = w.id === DEFAULT_WORKSPACE.id;
    const count = counts.get(w.id) ?? 0;
    const row = h_flex().id(`ws-${w.id}`).w_full().min_h(48).px(12).py(8).gap(10).items_center();
    if (this.deleting === w.id) {
      const where = store.list.find((k) => k.id === DEFAULT_WORKSPACE.id)?.name ?? DEFAULT_WORKSPACE.name;
      const detail = count ? `Ses ${count} space${count > 1 ? "s" : ""} iront dans « ${where} ».` : "Il ne contient aucun space.";
      return row.bg(withAlpha(t.ansi1, 0.06))
        .child(tile(ICONS.trash, t.ansi1))
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(12.5).text_color(t.foreground).child(`Supprimer « ${w.name} » ? ${detail}`))
        .child(button(`ws-delete-cancel-${w.id}`, "Annuler", "plain", t, (cx) => { this.deleting = null; cx.notify(); }))
        .child(button(`ws-delete-yes-${w.id}`, "Supprimer", "danger", t, (cx) => this.deleteWorkspace(w.id, cx)));
    }
    const renaming = this.renaming === w.id;
    const name = renaming
      ? Input.new(this.renameInput).flex_1().h(28).px(8).rounded(6).border_1().border_color(t.accent).bg(t.background).text_size(12.5).text_color(t.foreground)
      : div().id(`ws-name-${w.id}`).flex_1().min_w(0).truncate().text_size(13).font_medium().text_color(t.foreground).cursor_pointer()
        .on_click((e, cx) => { if (e.click_count === 2) this.startRename(w, cx); }).child(w.name);
    return row
      .child(tile(w.name.trim().charAt(0).toUpperCase() || "·", isDefault ? t.accent : markColor(t, index)))
      .child(name)
      .when(isDefault && !renaming, (el) => el.child(pill("par défaut", t.muted)))
      .when(!renaming, (el) => el.child(div().flex_none().w(62).text_right().text_size(11.5).text_color(t.dim).child(`${count} space${count > 1 ? "s" : ""}`)))
      .child(h_flex().flex_none().gap(1).items_center()
        .child(iconButton(`ws-up-${w.id}`, ICONS.up, "Monter", t, (cx) => this.moveWorkspace(w.id, -1, cx), { disabled: index === 0 || !writable }))
        .child(iconButton(`ws-down-${w.id}`, ICONS.down, "Descendre", t, (cx) => this.moveWorkspace(w.id, 1, cx), { disabled: index === store.list.length - 1 || !writable }))
        .child(renaming
          ? iconButton(`ws-rename-ok-${w.id}`, ICONS.check, "Valider", t, (cx) => this.finishRename(cx))
          : iconButton(`ws-rename-${w.id}`, ICONS.pen, "Renommer", t, (cx) => this.startRename(w, cx), { disabled: !writable }))
        .child(iconButton(`ws-delete-${w.id}`, ICONS.trash,
          isDefault ? "Le workspace par défaut accueille les spaces sans workspace : il ne se supprime pas" : "Supprimer",
          t, (cx) => { this.deleting = w.id; this.renaming = null; cx.notify(); }, { disabled: isDefault || !writable, danger: true })));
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
    const readOnly = !writable
      ? `${this.machine} : ${why}. ${state === "unknown" ? "Ses workspaces n'ont jamais été lus." : "Dernière copie connue, en lecture seule."}`
      : state === "offline" ? `Lecture impossible : ${error}` : "";
    const listDimmed = !store.enabled || !writable;
    const addRow = h_flex().id("ws-add-row").w_full().px(12).py(8).gap(10).items_center().bg(withAlpha(t.background, 0.4))
      .child(h_flex().size(28).flex_none().items_center().justify_center().rounded(8).border_1().border_color(t.border).text_color(t.dim).child(svg(ICONS.plus).size(13)))
      .child(Input.new(this.addInput).flex_1().h(28).px(2).text_size(12.5).text_color(t.foreground))
      .child(button("ws-add", "Ajouter", "primary", t, (cx) => this.addWorkspace(cx), { disabled: !writable }));
    return v_flex().gap(16)
      .when(this.machineChoices().length > 1, (el) => el.child(this.machinePicker(t)))
      .when(Boolean(readOnly), (el) => el.child(notice("ws-read-only", readOnly, t.blocked, { icon: ICONS.alert })))
      .child(card("ws-option", [settingRow("ws-option-row", "Utiliser les workspaces",
        "Regroupe les spaces de la barre latérale (travail, perso…). Glisse un space sur un workspace pour l'y ranger.",
        toggle("ws-enabled", store.enabled, t, (cx) => this.setEnabled(!store.enabled, cx), { disabled: !writable }), t, { dimmed: !writable })], t))
      .child(v_flex().gap(6).when(listDimmed, (el) => el.opacity(0.55))
        .child(groupLabel("Workspaces", t, { count: store.list.length }))
        .child(card("ws-list", [...store.list.map((w, i) => this.workspaceRow(w, i, store, counts, writable, t)), addRow], t)))
      .when(Boolean(this.saveError), (el) => el.child(notice("ws-save-error", this.saveError, t.blocked, { icon: ICONS.alert })));
  }

  field(label, control, t, hint = "") {
    return h_flex().gap(12).items_start()
      .child(div().w(132).flex_none().pt(7).text_size(12).text_color(t.muted).child(label))
      .child(v_flex().flex_1().min_w(0).gap(4).child(control)
        .when(Boolean(hint), (el) => el.child(div().whitespace_normal().text_size(11).text_color(t.dim).child(hint))));
  }

  textField(state, t) {
    return Input.new(state).w_full().h(30).px(10).rounded(7).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground);
  }

  projectFormRow(t) {
    const { draft, inputs, error, saving } = this.projectForm;
    const repoField = ([key, state]) => this.field(key ? `Dépôt · ${key}` : "Dépôt · cet ordinateur",
      h_flex().gap(6).items_center().child(div().flex_1().min_w(0).child(this.textField(state, t)))
        .when(!key, (el) => el.child(button("project-pick-folder", "Choisir…", "plain", t, (cx) => this.chooseRepoFolder(key, cx), { icon: ICONS.folder }))), t);
    return v_flex().id("project-form").relative().w_full().p(14).gap(10).bg(withAlpha(t.accent, 0.04))
      .child(div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent))
      .child(h_flex().gap(10).items_center().pb(2)
        .child(tile(draft.id ? ICONS.pen : ICONS.plus, t.accent))
        .child(div().text_size(13).font_semibold().child(draft.id ? `Modifier « ${draft.name} »` : "Nouveau projet")))
      .child(this.field("Nom", this.textField(inputs.name, t), t, draft.id ? `id ${draft.id} · contexte benni/context-${draft.id}.md` : "L'id et le fichier de contexte se déduisent du nom."))
      .children(Object.entries(inputs.repo).map(repoField))
      .child(this.field("Sous-dossier", this.textField(inputs.subfolder, t), t, "Où l'agent démarre, depuis la racine du dépôt."))
      .child(this.field("Préfixe de branche", this.textField(inputs.branchPrefix, t), t))
      .child(this.field("Base", this.textField(inputs.baseRef, t), t, "La branche d'où part chaque worktree."))
      .child(this.field("Worktree par tâche", h_flex().h(30).items_center().child(toggle("project-worktree", draft.worktree, t, (cx) => { draft.worktree = !draft.worktree; cx.notify(); })), t,
        draft.worktree ? "Chaque tâche a sa branche et son dossier." : "L'agent travaille dans le dépôt, sur sa branche courante."))
      .when(Boolean(error), (el) => el.child(notice("project-form-error", error, t.blocked, { icon: ICONS.alert })))
      .child(h_flex().pt(4).gap(8).justify_end()
        .child(button("project-cancel", "Annuler", "plain", t, (cx) => { this.closeProjectForm(); cx.notify(); }))
        .child(button("project-save", saving ? "Enregistrement…" : "Enregistrer", "primary", t, (cx) => this.saveProjectForm(cx), { disabled: saving })));
  }

  projectRow(entry, index, t) {
    const row = h_flex().id(`project-${entry.id}`).w_full().min_h(52).px(12).py(8).gap(10).items_center();
    if (this.deletingProject === entry.id) {
      return row.bg(withAlpha(t.ansi1, 0.06))
        .child(tile(ICONS.trash, t.ansi1))
        .child(div().flex_1().min_w(0).whitespace_normal().text_size(12.5).child(`Supprimer « ${entry.name ?? entry.id} » ? Ses tâches gardent leur id de projet.`))
        .child(button(`project-delete-cancel-${entry.id}`, "Annuler", "plain", t, (cx) => { this.deletingProject = null; cx.notify(); }))
        .child(button(`project-delete-yes-${entry.id}`, "Supprimer", "danger", t, (cx) => this.deleteProject(entry.id, cx)));
    }
    const name = entry.name || entry.id;
    return row
      .child(tile(name.charAt(0).toUpperCase(), markColor(t, index)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(7).items_center()
          .child(div().min_w(0).truncate().text_size(13).font_medium().child(name))
          .when(entry.worktree === false, (el) => el.child(pill("sur place", t.muted))))
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(repoSummary(entry))))
      .child(h_flex().flex_none().gap(1)
        .child(iconButton(`project-edit-${entry.id}`, ICONS.pen, "Modifier", t, (cx) => this.openProjectForm(entry, cx)))
        .child(iconButton(`project-delete-${entry.id}`, ICONS.trash, "Supprimer", t,
          (cx) => { this.deletingProject = entry.id; this.closeProjectForm(); cx.notify(); }, { danger: true })));
  }

  projectsSection(t) {
    const { state, json, error } = this.projects;
    const where = h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
      .child(svg(ICONS.folder).size(12).flex_none())
      .child("Enregistrés dans benni/projects.json de cet ordinateur.");
    if (state === "loading") return v_flex().gap(8).child(skeletonBar(220, t)).child(skeletonBar(160, t));
    if (state === "invalid") {
      return v_flex().gap(12)
        .child(notice("projects-invalid", `${error} Corrige le fichier à la main : les Réglages ne l'écraseront pas.`, t.blocked, { icon: ICONS.alert }))
        .child(h_flex().gap(8)
          .child(button("projects-copy-path", "Copier le chemin", "plain", t, (cx) => cx.write_to_clipboard(`${appHome()}/${PROJECTS_FILE}`)))
          .child(button("projects-reload", "Relire", "plain", t, (cx) => this.readProjectsFile(cx), { icon: ICONS.refresh })));
    }
    const entries = listedProjects(json);
    const editingId = this.projectForm?.draft.id ?? null;
    const addButton = button("project-add", "Nouveau projet", "primary", t, (cx) => this.openProjectForm(null, cx), { icon: ICONS.plus });
    const rows = [
      ...entries.map((entry, index) => (this.projectForm && editingId === entry.id ? this.projectFormRow(t) : this.projectRow(entry, index, t))),
      this.projectForm && !editingId ? this.projectFormRow(t) : null,
    ].filter(Boolean);
    return v_flex().gap(8)
      .child(groupLabel("Projets", t, { count: entries.length, right: this.projectForm ? null : addButton }))
      .child(rows.length
        ? card("projects-list", rows, t)
        : card("projects-empty", [emptyState("projects-none", ICONS.folder, "Aucun projet déclaré.",
          "Un projet donne à « + Claude » le dépôt à ouvrir sur chaque machine, sa branche de base et son préfixe.", t)], t))
      .child(div().pt(4).child(where))
      .when(Boolean(this.saveError) && !this.projectForm, (el) => el.child(notice("projects-save-error", this.saveError, t.blocked, { icon: ICONS.alert })));
  }

  // "Cet ordinateur", then each machine: whose workspaces the section shows and edits.
  machinePicker(t) {
    const options = this.machineChoices().map((machine) => ({
      id: machine ?? "",
      label: machine ?? "Cet ordinateur",
      icon: `mods/workspace-chrome/${machine ? "server" : "monitor"}.svg`,
      dot: machine ? (this.machineReach(machine).writable ? t.ansi2 : t.dim) : null,
    }));
    return h_flex().child(segmented("ws-machine", options, this.machine ?? "", t, (id, cx) => this.chooseMachine(id || null, cx)));
  }

  wslSection(t) {
    const available = onWindows();
    const on = available && shared(WSL_OPTION_KEY) === true;
    const name = this.wslConfig.machine;
    const machine = machines().find((m) => m.name === name);
    const setup = shared(WSL_SETUP_KEY);
    const running = setup?.phase === "running";
    const [stateText, stateTint] = running ? ["Préparation de WSL… (installer sshd peut prendre quelques minutes)", t.working]
      : setup?.phase === "failed" ? [`Préparation échouée : ${setup.error}`, t.blocked]
      : machine ? [`Machine ${name} : ${machine.layout === "ready" ? "connectée" : machine.layout === "loading" ? "en connexion" : "hors ligne"}.`, machine.layout === "ready" ? t.ansi2 : t.muted]
      : [`Machine ${name} absente.`, t.muted];
    const port = this.wslConfig.port ?? 2222;
    const prepares = [
      `un serveur OpenSSH dans la distribution${this.wslConfig.distro ? ` ${this.wslConfig.distro}` : " par défaut"}, installé en root, sur 127.0.0.1:${port} seulement et par clé seulement ;`,
      "la clé ~/.ssh/herdr_wsl_ed25519, sans phrase de passe (Herdr se connecte seul), acceptée depuis ce PC seulement ;",
      `une entrée « Host ${name} » dans ~/.ssh/config et la machine Herdr ${name}.`,
    ];
    const statusRow = on ? h_flex().id("wsl-status").w_full().px(14).py(10).gap(10).items_center()
      .child(running ? svg(SPINNER).size(14).flex_none().text_color(t.working).spin(900) : div().size(8).mx(3).flex_none().rounded_full().bg(stateTint))
      .child(div().flex_1().min_w(0).whitespace_normal().text_size(12).text_color(stateTint === t.ansi2 ? t.foreground : stateTint).child(stateText))
      .when(!running, (el) => el.child(button("wsl-setup", setup?.phase === "failed" ? "Réessayer" : "Préparer à nouveau", setup?.phase === "failed" ? "primary" : "plain", t,
        (cx) => this.startWslSetup(cx), { icon: ICONS.refresh }))) : null;
    return v_flex().gap(16)
      .when(!available, (el) => el.child(notice("wsl-unavailable", "WSL n'existe que sous Windows : l'option est inactive sur cet ordinateur.", t.muted, { icon: ICONS.alert })))
      .child(card("wsl-option", [
        settingRow("wsl-option-row", "Travailler dans WSL",
          "Ajoute une ligne WSL en bas de la barre latérale (état de la connexion, nouveau space, reconnexion), garde la distribution allumée, masque « This computer » tant qu'il n'a aucun space et envoie le + des Spaces vers WSL.",
          toggle("wsl-enabled", on, t, (cx) => this.setWslOption(!on, cx), { disabled: !available }), t, { dimmed: !available }),
        statusRow,
      ], t))
      .child(v_flex().gap(6)
        .child(groupLabel("À l'activation, si la machine n'existe pas, Herdr prépare :", t))
        .child(card("wsl-prepares", prepares.map((line, index) => h_flex().id(`wsl-prepare-${index}`).w_full().px(14).py(9).gap(10).items_start()
          .child(svg(ICONS.check).mt(2).size(12).flex_none().text_color(t.accent))
          .child(div().flex_1().min_w(0).whitespace_normal().text_size(11.5).text_color(t.muted).child(line))), t)))
      .child(div().w_full().whitespace_normal().text_size(11).text_color(t.dim)
        .child("Autre port, distribution ou nom : port, distro, machine dans benni/wsl.json, puis « Préparer à nouveau ». Pour remplacer les spaces PowerShell nus par des spaces WSL : \"redirect_local\": true dans ce fichier."));
  }

  channelChoice(channel, title, detail, t) {
    const chosen = chosenChannel() === channel;
    const locked = this.update.phase === "installing";
    return v_flex().id(`channel-${channel}`).flex_1().min_w(0).gap(6).p(12).rounded(10).border_1()
      .border_color(chosen ? t.accent : t.border).bg(chosen ? withAlpha(t.accent, 0.06) : t.surface)
      .when(!chosen && !locked, (el) => el.cursor_pointer().hover((s) => s.border_color(t.input).bg(t.hover)).on_click((_e, cx) => this.chooseChannel(channel, cx)))
      .when(locked && !chosen, (el) => el.opacity(0.5))
      .child(h_flex().gap(8).items_center()
        .child(h_flex().size(16).flex_none().items_center().justify_center().rounded_full().border_1().border_color(chosen ? t.accent : t.input)
          .when(chosen, (el) => el.child(div().size(8).rounded_full().bg(t.accent))))
        .child(div().text_size(13).font_semibold().text_color(t.foreground).child(title))
        .child(div().flex_1())
        .child(div().px(6).h(18).flex().items_center().rounded(5).bg(t.hover).font_family(MONO).text_size(10.5).text_color(t.muted).child(CHANNEL_BRANCHES[channel])))
      .child(div().pl(24).w_full().whitespace_normal().text_size(11.5).text_color(t.muted).child(detail));
  }

  commitChip(label, commit, t, { highlighted = false } = {}) {
    return h_flex().gap(5).items_center().text_size(11).text_color(t.dim)
      .child(label)
      .child(div().px(6).h(18).flex().items_center().rounded(5).font_family(MONO).text_size(10.5)
        .bg(highlighted ? withAlpha(t.accent, 0.12) : t.hover).text_color(highlighted ? t.accent : t.muted).child(shortCommit(commit)));
  }

  updateSection(t) {
    const { phase, branch, installed, latest, error } = this.update;
    const [statusText, statusTint, statusIcon] = {
      checking: ["Recherche d'une nouvelle version…", t.muted, null],
      current: ["Le layout est à jour.", t.ansi2, ICONS.current],
      outdated: ["Une nouvelle version est disponible.", t.accent, ICONS.outdated],
      unknown: ["Version installée inconnue : la mise à jour installera la dernière.", t.muted, ICONS.alert],
      error: [`Vérification impossible : ${error}`, t.blocked, ICONS.alert],
      installing: ["Installation en cours…", t.working, null],
      failed: [`Échec de la mise à jour : ${error}`, t.blocked, ICONS.alert],
    }[phase];
    const canInstall = ["outdated", "unknown", "failed"].includes(phase);
    const canCheck = ["current", "error", "unknown", "outdated", "failed"].includes(phase);
    const statusMark = statusIcon ? tile(statusIcon, statusTint, { size: 36 })
      : h_flex().size(36).flex_none().items_center().justify_center().rounded(10).bg(withAlpha(statusTint, 0.12)).text_color(statusTint)
        .child(svg(SPINNER).size(16).spin(900));
    return v_flex().gap(16)
      .child(v_flex().gap(6)
        .child(groupLabel("Canal", t))
        .child(h_flex().gap(10).items_stretch()
          .child(this.channelChoice("stable", "Stable", "Les fonctionnalités terminées.", t))
          .child(this.channelChoice("canary", "Canary", "Les modifications en cours, dès qu'elles sont poussées. Peut casser.", t))))
      .child(card("update-status", [
        h_flex().id("update-status-row").w_full().p(14).gap(12).items_center()
          .child(statusMark)
          .child(v_flex().flex_1().min_w(0).gap(5)
            .child(div().w_full().whitespace_normal().text_size(13).font_medium().text_color(phase === "current" ? t.foreground : statusTint).child(statusText))
            .child(h_flex().gap(10).items_center().flex_wrap()
              .child(this.commitChip("Installée", installed, t))
              .child(svg(ICONS.chevronRight).size(11).text_color(t.dim))
              .child(this.commitChip("Dernière", latest, t, { highlighted: phase === "outdated" })))),
        canInstall || canCheck ? h_flex().id("update-actions").w_full().px(14).py(10).gap(8).items_center().bg(withAlpha(t.background, 0.4))
          .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`Branche ${branch}`))
          .when(canCheck, (el) => el.child(button("update-check", "Vérifier", "plain", t, (cx) => { this.checkForUpdate(cx); cx.notify(); }, { icon: ICONS.refresh })))
          .when(canInstall, (el) => el.child(button("update-install", "Mettre à jour", "primary", t, (cx) => this.installUpdate(cx), { icon: ICONS.outdated }))) : null,
      ], t))
      .child(div().w_full().whitespace_normal().text_size(11).text_color(t.dim)
        .child(`Compare le layout installé à la branche ${branch} de ${LAYOUT_REPO.replace("https://", "")}. La mise à jour remplace le layout et ses mods ; les anciennes versions sont gardées dans backups/.`));
  }

  navItem(section, t) {
    const on = this.section === section.id;
    const hasUpdate = section.id === "update" && this.update.phase === "outdated";
    return h_flex().id(`section-${section.id}`).h(32).px(10).gap(9).items_center().rounded(7).text_size(12.5)
      .bg(on ? t.selected : withAlpha(t.selected, 0.0)).text_color(on ? t.foreground : t.muted)
      .when(on, (el) => el.font_medium())
      .when(!on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { this.section = section.id; cx.notify(); })
      .child(svg(section.icon).size(15).flex_none().text_color(on ? t.accent : t.dim))
      .child(div().flex_1().min_w(0).truncate().child(section.label))
      .when(hasUpdate, (el) => el.child(pill("1", t.accent)));
  }

  render() {
    const t = theme();
    const current = SECTIONS.find((s) => s.id === this.section);
    const installed = this.update.installed;
    return h_flex().id("settings").track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
      .size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .child(v_flex().w(184).flex_none().h_full().px(10).pt(14).pb(12).gap(2).bg(withAlpha(t.background, 0.5)).border_r_1().border_color(t.border)
        .child(h_flex().px(8).pb(14).gap(9).items_center()
          .child(tile("mods/workspace-chrome/settings.svg", t.accent, { size: 26 }))
          .child(v_flex().min_w(0)
            .child(div().text_size(13).font_semibold().child("Réglages"))
            .child(div().text_size(10.5).text_color(t.dim).child("Layout benni"))))
        .children(SECTIONS.map((s) => this.navItem(s, t)))
        .child(div().flex_1())
        .child(h_flex().px(8).gap(6).items_center().text_size(10.5).text_color(t.dim)
          .child(div().size(6).flex_none().rounded_full().bg(chosenChannel() === "canary" ? t.ansi3 : t.ansi2))
          .child(chosenChannel() === "canary" ? "Canary" : "Stable")
          .when(Boolean(installed), (el) => el.child(div().font_family(MONO).child(shortCommit(installed))))))
      .child(v_flex().flex_1().min_w(0).h_full()
        .child(h_flex().px(24).pt(20).pb(16).gap(12).items_start()
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(div().text_size(16).font_semibold().child(current.label))
            .child(div().w_full().whitespace_normal().text_size(12).text_color(t.muted).child(current.summary)))
          .child(iconButton("settings-close", "mods/pane/close.svg", "Fermer (Esc)", t, () => closeOverlay(props().overlay))))
        .child(v_flex().id("settings-body").flex_1().min_h(0).px(24).pb(24).overflow_y_scrollbar()
          .child(checking() ? this.checkViews(t) : this.sectionBody(this.section, t))));
  }

  sectionBody(section, t) {
    if (section === "projects") return this.projectsSection(t);
    if (section === "wsl") return this.wslSection(t);
    if (section === "update") return this.updateSection(t);
    return this.workspacesSection(t);
  }

  // Under `herdr-app check`: every section, then a project's confirmation, the project form and each update state.
  checkViews(t) {
    const views = SECTIONS.map((s) => this.sectionBody(s.id, t));
    this.deletingProject = "hc-layout";
    views.push(this.projectsSection(t));
    this.deletingProject = null;
    this.projectForm = this.sampleProjectForm;
    views.push(this.projectsSection(t));
    this.projectForm = null;
    const update = this.update;
    for (const phase of ["current", "outdated", "failed", "installing"]) {
      this.update = { phase, branch: "main", installed: "0f97cdc1", latest: "20aca001", error: "install.sh a échoué (code 1)" };
      views.push(this.updateSection(t));
    }
    this.update = update;
    return v_flex().gap(24).children(views);
  }
}

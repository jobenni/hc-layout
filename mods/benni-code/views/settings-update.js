// The layout's own updates, from its repository: the channel, whether another version waits, and its install.
// install.sh replaces this mod, and Herdr's reload ends the children of its exec: it runs detached and writes its log
// between « install-start <seconds> » and « install-exit <code> » (as mods/benni-settings does, which shares the channel).
// Windows has neither nohup nor a bash of its own: there benni-settings' update-windows.ps1 runs install.ps1 in an hc
// terminal, which outlives the reload, and writes the same log.

import { h_flex } from "gpui-base";
import { appHome, exec, hc, notify, readTextFile, setShared, shared, window as appWindow, writeTextFile } from "herdr";
import { badge, button, segmented } from "../ui/controls.js";
import { installState } from "./settings-model.js";
import { note } from "./settings-page.js";

const REPOSITORY = "https://github.com/jobenni/hc-layout.git";
const CHANNEL_KEY = "benni.channel";
const BRANCHES = { stable: "main", canary: "canary" };
export const CHANNELS = [{ id: "stable", label: "Stable" }, { id: "canary", label: "Canary" }];
const INSTALL = ['echo "install-start $(date +%s)"', "source=$(mktemp -d)", `trap 'status=$?; rm -rf "$source"; echo "install-exit $status"' EXIT`, "set -e", 'git clone --depth 1 --quiet --branch "$2" "$1" "$source"', 'HERDR_APP_HOME="$3" bash "$source/install.sh"'].join("\n");
const DETACHED = 'nohup bash -c "$0" bash "$@" >"$3/hc-layout-install.log" 2>&1 </dev/null &';
const LOOK_EVERY_MS = 1000;
const WINDOWS_INSTALL_TERMINAL = "layout-install";
const logPath = () => `${appHome()}/hc-layout-install.log`;

async function startInstallOnWindows(branch) {
  await writeTextFile(logPath(), `install-start ${Math.floor(Date.now() / 1000)}\n`, await readTextFile(logPath()));
  await hc(["rm", WINDOWS_INSTALL_TERMINAL]).catch(() => {});
  return hc(["run", "--bg", "--no-parent", "--no-notify", "--name", WINDOWS_INSTALL_TERMINAL, "--",
    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", `${appHome()}/mods/benni-settings/update-windows.ps1`,
    "-Repo", REPOSITORY, "-Branch", branch, "-AppHome", appHome(), "-LogFile", logPath()]);
}

const startInstall = (branch) => (appWindow()?.platform === "windows"
  ? startInstallOnWindows(branch)
  : exec("bash", ["-c", DETACHED, INSTALL, REPOSITORY, branch, appHome()]));

export const channel = () => (shared(CHANNEL_KEY) === "canary" ? "canary" : "stable");
const installedCommit = async () => JSON.parse(await readTextFile(`${appHome()}/hc-layout.json`).catch(() => null) ?? "null")?.commit ?? null;

export class LayoutUpdate {
  /** { phase: "idle" | "checking" | "current" | "waiting" | "installing" | "failed", latest, problem } */
  state = { phase: "idle", latest: null, problem: null };

  set(state, cx) {
    this.state = { latest: null, problem: null, ...state };
    cx.notify();
  }

  choose(id, cx) {
    setShared(CHANNEL_KEY, id);
    this.check(cx);
  }

  /** The section was opened: looks once by itself, then waits to be asked. */
  enter(cx) {
    if (this.state.phase === "idle") this.check(cx);
  }

  check(cx) {
    const asked = channel();
    this.set({ phase: "checking" }, cx);
    cx.spawn(async (cx) => {
      const [told, installed] = await Promise.all([exec("git", ["ls-remote", REPOSITORY, `refs/heads/${BRANCHES[asked]}`], { timeout: 20000 }).catch((error) => ({ code: 1, stdout: "", stderr: error.message })), installedCommit()]);
      if (asked !== channel()) return;
      const latest = told.stdout.split(/\s/)[0];
      if (told.code !== 0 || !latest) return this.set({ phase: "failed", problem: told.stderr.trim() || "GitHub n'a pas répondu." }, cx);
      this.set({ phase: latest === installed ? "current" : "waiting", latest }, cx);
    });
  }

  install(cx) {
    this.set({ phase: "installing" }, cx);
    cx.spawn(async (cx) => {
      await startInstall(BRANCHES[channel()]);
      for (;;) {
        await cx.sleep(LOOK_EVERY_MS);
        const run = installState(await readTextFile(logPath()), Date.now());
        if (run.isRunning) continue;
        if (run.code === 0) { notify({ title: "Layout mis à jour", level: "success" }); return this.set({ phase: "current" }, cx); }
        return this.set({ phase: "failed", problem: run.lastLines || "L'installation s'est arrêtée sans finir." }, cx);
      }
    });
  }

  /** The two rows of « Mise à jour ». */
  rows(page, t) {
    const { phase, latest, problem } = this.state;
    const said = { idle: "", checking: "Vérification…", current: "À jour", waiting: `${latest?.slice(0, 7)} attend`, installing: "Installation…", failed: "Échec" }[phase];
    const isBusy = phase === "checking" || phase === "installing";
    return [
      page.row("update-channel", channel() === "canary" ? "Les modifications en cours, dès qu'elles sont poussées. Peut casser." : "Ce qui a été essayé puis déployé.", segmented("update-channel-choice", CHANNELS, channel(), t, (id, cx) => this.choose(id, cx)), t),
      page.row("layout-update", problem ?? "Remplace les mods et le layout installés par ceux du canal choisi.", h_flex().gap(8).items_center().flex_none()
        .when(said !== "", (el) => el.child(phase === "failed" ? badge(said, t.error) : note(said, t)))
        .child(phase === "waiting" ? button("layout-install", "Installer", "primary", t, (cx) => this.install(cx)) : button("layout-check", "Chercher", "outline", t, (cx) => this.check(cx), { icon: "refresh-cw", disabled: isBusy })), t),
    ];
  }
}

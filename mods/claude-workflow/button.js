import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, focused, theme, nextCommand, checking, window as appWindow } from "herdr";
import { readClaudeTerminal, readRuns, readSteps, isRunInProgress, machineOfSpace } from "./workflow-files.js";
import { openViewer } from "./viewer-overlay.js";

const POLL_EVERY_MS = 4000;

function claudePaneToWatch() {
  const tab = focused()?.tab;
  const claudePanes = panes().filter((p) => p.tab === tab && p.terminal && p.app === "claude-code");
  return claudePanes.find((p) => p.focused) ?? claudePanes[0] ?? null;
}

export class WorkflowButton {
  init(cx) {
    this.watched = null;
    this.shown = null;
    this.reading = false;
    cx.timer.every(POLL_EVERY_MS, (cx) => {
      if (appWindow()?.visible !== false) this.refresh(cx);
    });
    this.refresh(cx);
    cx.spawn(async () => {
      for (;;) {
        if ((await nextCommand()) === "open" && this.shown) this.showRunInProgress();
      }
    });
  }

  refresh(cx) {
    if (checking() || this.reading) return;
    const pane = claudePaneToWatch();
    this.watched = pane?.terminal ?? null;
    if (!pane) {
      if (this.shown) { this.shown = null; cx.notify(); }
      return;
    }
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        this.shown = await this.readRunInProgress(pane.terminal, machineOfSpace(focused()?.space));
      } catch (error) {
        console.log(`claude-workflow: ${error.message}`);
        this.shown = null;
      } finally {
        this.reading = false;
      }
      cx.notify();
    });
  }

  async readRunInProgress(terminal, machine) {
    const claude = await readClaudeTerminal(terminal);
    if (!claude?.pid || !claude.workingTaskIds.length) return null;
    const { runs } = await readRuns(machine, claude.pid);
    const run = runs.find((r) => isRunInProgress(r, claude.workingTaskIds));
    if (!run) return null;
    const { steps } = await readSteps(machine, run.dir);
    const finished = steps.filter((s) => s.state !== "running").length;
    return { terminal, machine, pid: claude.pid, run, finished, started: steps.length };
  }

  showRunInProgress() {
    const { terminal, machine, pid, run } = this.shown;
    openViewer({ terminal, tab: focused()?.tab, machine, pid, runId: run.runId });
  }

  render(cx) {
    const pane = claudePaneToWatch();
    if ((pane?.terminal ?? null) !== this.watched) this.refresh(cx);
    if (!this.shown || this.shown.terminal !== pane?.terminal) return div();
    const t = theme();
    const { run, finished, started } = this.shown;
    return h_flex()
      .id("workflow-button")
      .gap(7)
      .px(10)
      .h(28)
      .items_center()
      .rounded(6)
      .text_size(12)
      .text_color(t.foreground)
      .hover((s) => s.bg(t.hover))
      .tooltip("Voir le workflow en cours")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(() => this.showRunInProgress())
      .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
      .child(div().font_medium().max_w(220).truncate().child(run.name ?? "Workflow"))
      .child(div().text_color(t.dim).child(`${finished}/${started}`));
  }
}

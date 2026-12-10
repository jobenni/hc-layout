import { View, div } from "gpui-kit";
import { props, checking } from "herdr";
import { CockpitWorker } from "./worker.js";
import { CockpitPanel } from "./panel.js";
import { HookDialog } from "./hook-dialog.js";

// One mod, one copy per props.role: "worker" (the invisible floating block, the only actor),
// "panel" (the Cockpit column) and "hook" (the dialog that installs the SessionStart hook).
// Any other copy draws nothing and does nothing. `herdr-app check` gives no role: it draws every
// role's view then, each init returning early under checking().
const ROLES = { worker: CockpitWorker, panel: CockpitPanel, hook: HookDialog };

class Inert {
  init() {}
  render() {
    return div();
  }
}

export default class BenniCockpit extends View {
  init(_props, cx) {
    const Role = ROLES[props()?.role];
    this.parts = Role ? [new Role()] : checking() ? Object.values(ROLES).map((Part) => new Part()) : [new Inert()];
    for (const part of this.parts) part.init(cx);
  }

  render(cx) {
    if (this.parts.length === 1) return this.parts[0].render(cx);
    return div().size_full().children(this.parts.map((part) => part.render(cx)));
  }
}

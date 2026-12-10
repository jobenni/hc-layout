import { View, div } from "gpui-kit";
import "./contract.js";
import "./bundle.js";
import "./agent-order.js";
import "./ask-notices.js";
import "./hook-settings.js";
import "./machine-files.js";

// The Cockpit's copies (panel, worker, dialogs) arrive with the next sub-slices; until then no
// layout mounts this mod and a copy draws nothing. The imports let `herdr-app check` load the
// Cockpit's modules in Herdr's own runtime.
export default class BenniCockpit extends View {
  render() {
    return div();
  }
}

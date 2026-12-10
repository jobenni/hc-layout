import { View } from "gpui-kit";
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, theme, checking } from "herdr";
import { RoutineScheduler } from "./scheduler.js";
import { RoutinesScreen } from "./screen.js";

// One mod, two roles: the scheduler (an invisible floating block of the layout) and the screen
// it opens over the work column (props.role "screen").
export default class BenniRoutines extends View {
  init(_props, cx) {
    this.part = props()?.role === "screen" ? new RoutinesScreen() : new RoutineScheduler();
    this.part.init(cx);
    // `herdr-app check` renders the screen's states too, from sample routines and runs.
    if (checking() && !(this.part instanceof RoutinesScreen)) { this.checkScreen = new RoutinesScreen(); this.checkScreen.init(cx); }
  }

  render(cx) {
    if (!this.checkScreen) return this.part.render(cx);
    return v_flex().child(div().child(this.part.render(cx))).child(this.checkScreen.checkViews(theme()));
  }
}

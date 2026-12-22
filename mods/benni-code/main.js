// One mod for the whole window: the layout's blocks each show the screen named by their `role` prop.

import { View, div } from "gpui-kit";
import { checking, nextCommand, notify, props } from "herdr";
import { areaWithKeyboard, confirmArea, wasReachedByKey } from "./client-areas.js";
import { PAGE_KEYS, runCommand } from "./client-commands.js";
import { CHANGED, MOVED, keepPlace } from "./client-navigation.js";
import { EngineClient } from "./client.js";
import { SidebarScreen } from "./views/sidebar.js";
import { ChatScreen } from "./views/chat.js";
import { PAGES, PANEL_VIEWS, shownPage } from "./views/chat-panels.js";
import { PanelScreen } from "./views/chat-panel.js";
import { PaletteScreen } from "./views/palette.js";
import { RecentScreen } from "./views/palette-recent.js";
import { PictureScreen } from "./views/chat-picture.js";
import { DiffScreen } from "./views/diff.js";
import { FilesScreen } from "./views/files.js";
import { TerminalsScreen } from "./views/terminals.js";
import { SubagentsScreen } from "./views/subagents.js";
import { WorkflowsScreen } from "./views/workflows.js";
import { PullRequestsScreen } from "./views/pull-requests.js";
import { IssuesScreen } from "./views/issues.js";
import { UsageScreen } from "./views/usage.js";
import { SideScreen } from "./views/side.js";
import { ConfirmScreen } from "./views/sidebar-confirm.js";
import { ScheduleScreen } from "./views/schedule.js";
import { SettingsScreen } from "./views/settings.js";
import { ToastRelay, ToastStack } from "./views/toasts.js";
import { preference } from "./views/settings-preferences.js";
import { followTimeFormat } from "./ui/format.js";
import { tokens } from "./ui/tokens.js";

/**
 * A screen: constructor(engine, props), init(cx), render(cx), and if it needs them moved(cx), when the window shows
 * another place, sharedChanged(cx), when a draft or the last action changed, command(name, cx), for the keys and
 * the palette (client-commands.js runs those about the window), and closed(), when it goes.
 */
const SCREENS = {
  sidebar: SidebarScreen, chat: ChatScreen, panel: PanelScreen,
  diff: DiffScreen,
  files: FilesScreen,
  terminals: TerminalsScreen,
  subagents: SubagentsScreen,
  workflows: WorkflowsScreen,
  side: SideScreen,
  "pull-requests": PullRequestsScreen,
  issues: IssuesScreen,
  usage: UsageScreen,
  schedule: ScheduleScreen,
  settings: SettingsScreen,
  // Above the window: views/palette-open.js, palette-recent.js, chat-picture.js and sidebar-confirm.js open them.
  palette: PaletteScreen,
  recent: RecentScreen,
  picture: PictureScreen,
  confirm: ConfirmScreen,
  toasts: ToastStack,
};

/** Herdr gives a notification to the mod the layout names in "toast", without a role. */
followTimeFormat(() => preference("timeFormat"));

/** The area of the window a copy fills, for those that have no field of their own to take the keyboard. */
const areaOf = (role) => (PAGES.some(({ id }) => id === role) ? "page" : role === "panel" || role === "side" || PANEL_VIEWS.some(({ id }) => id === role) ? "panel" : null);
const FOCUS_AFTER_MS = 30;

const screenOf = (given) => SCREENS[given.role] ?? (given.role === undefined && given.overlay ? ToastRelay : ChatScreen);

export default class BenniCode extends View {
  init(_props, cx) {
    const given = props() ?? {};
    const Screen = screenOf(given);
    const engine = new EngineClient(given, this);
    this.screen = new Screen(engine, given);
    this.screen.init(cx);
    this.role = given.role;
    this.area = areaOf(given.role);
    this.keyboard = this.area === null ? null : cx.focus_handle();
    if (checking()) return;
    if (this.area === "page" && shownPage() === this.role) this.takeKeyboard(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const name = await nextCommand();
        try {
          this.obey(name, { role: given.role, engine }, cx);
        } catch (error) {
          // The loop goes on: one failure must not leave this copy deaf to every key.
          notify({ title: "La commande n'a pas abouti", body: error.message, level: "error" });
        }
        cx.notify();
      }
    });
  }

  takeKeyboard(cx) {
    confirmArea(this.area);
    cx.timer.after(FOCUS_AFTER_MS, () => this.keyboard.focus());
  }

  /** A letter reaches a page only while none of its fields has the keyboard. */
  keyPressed({ key, modifiers }, cx) {
    const command = PAGE_KEYS[this.role]?.[key];
    if (!command || !this.keyboard.is_focused() || Object.values(modifiers).some(Boolean)) return;
    this.screen.command?.(command, cx);
    cx.notify();
  }

  obey(name, { role, engine }, cx) {
    if (this.area !== null && name === `focus-${this.area}`) this.takeKeyboard(cx);
    if (name === MOVED) {
      keepPlace();
      this.screen.moved?.(cx);
    } else if (name === CHANGED) {
      this.screen.sharedChanged?.(cx);
    } else {
      runCommand(name, { role, screen: this.screen, engine: this.screen.engine ?? engine }, cx);
    }
  }

  close() {
    this.screen.closed?.();
    this.screen.engine?.stop();
  }

  render(cx) {
    const shown = this.screen.render(cx);
    if (this.area === null) return shown;
    // The keyboard is taken only while this area has it: a press in it would take the message's otherwise.
    const hasKeyboard = areaWithKeyboard() === this.area;
    return div().id("area").relative().size_full().child(shown)
      .when(hasKeyboard, (el) => el.track_focus(this.keyboard).on_key_down((event, cx) => this.keyPressed(event, cx)))
      .when(hasKeyboard && wasReachedByKey(), (el) => el.child(div().absolute().inset_0().border_1().border_color(tokens().primary)));
  }
}

// The branches of the thread's folder: find one, switch to it, or make a new one from what is written.

import { div } from "gpui-kit";
import { h_flex, Input, InputState } from "gpui-base";
import { notify } from "herdr";
import { setTyping } from "../client-commands.js";
import { baseName } from "../ui/format.js";
import { icon } from "../ui/icons.js";
import { menuSurface, surface } from "../ui/menu.js";
import { TEXT } from "../ui/tokens.js";
import { branchChoices } from "./details-model.js";

const WIDTH = 300;

export class BranchPicker {
  /** `onSwitched(cx)`: the folder is on another branch. `isWorking()`: Claude works there, which forbids it. */
  constructor(engine, { folder, isWorking, onSwitched, close }) {
    Object.assign(this, { engine, folder, isWorking, onSwitched, close });
    this.branches = null;
    this.problem = null;
  }

  open(cx) {
    this.filter = InputState.new({ placeholder: "Chercher ou créer une branche" });
    this.filter.on("change", (_event, cx) => cx.notify());
    this.filter.on("submit", (_event, cx) => { const [first] = this.choices(); if (first && !first.takenBy) { this.close(cx); this.switchTo(first, cx); } });
    this.filter.on("focus", () => setTyping(true));
    this.filter.on("blur", () => setTyping(false));
    cx.timer.after(30, () => this.filter.focus());
    cx.spawn(async (cx) => {
      try {
        this.branches = await this.engine.rpc("git.branches", { folder: this.folder });
      } catch (error) {
        this.problem = error.message;
      }
      cx.notify();
    });
  }

  choices() {
    return branchChoices(this.branches ?? [], this.filter.value());
  }

  switchTo({ name, isNew }, cx) {
    cx.spawn(async (cx) => {
      try {
        await this.engine.rpc("git.switch", { folder: this.folder, branch: name, ...(isNew ? { create: true } : {}) });
        this.onSwitched(cx);
      } catch (error) {
        notify({ title: "Changement de branche refusé", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  render(t) {
    const locked = this.isWorking();
    const said = this.problem ?? (this.branches === null ? "Lecture des branches…" : locked ? "Claude travaille ici : attends qu'il ait fini pour changer de branche." : null);
    const items = this.choices().map((choice) => ({
      label: choice.isNew ? `Créer « ${choice.name} »` : choice.name, icon: choice.isNew ? "plus" : "git-branch", checked: choice.current,
      detail: choice.takenBy ? `Déjà dans ${baseName(choice.takenBy)}` : choice.remote ? "Sur le dépôt distant" : null, disabled: locked || Boolean(choice.takenBy), run: (cx) => this.switchTo(choice, cx),
    }));
    return surface("branch-picker", t).w(WIDTH)
      .child(h_flex().h(32).px(8).gap(8).items_center().child(icon("search", 14, t.muted)).child(div().flex_1().min_w(0).child(Input.new(this.filter))))
      .when(said !== null, (el) => el.child(div().px(8).py(6).whitespace_normal().text_size(TEXT.note).text_color(this.problem ? t.error : t.muted).child(said)))
      .when(items.length > 0, (el) => el.child(menuSurface("branch-list", t, items, this.close, { width: WIDTH - 10, tallest: 300 }).border_0().shadow_none().p(0)));
  }
}

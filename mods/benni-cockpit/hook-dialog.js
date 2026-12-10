import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared, props, closeOverlay, run, readTextFile, writeTextFile, appHome, home, checking } from "herdr";
import { settingsWithHookText, backupPathOf, homeRelative } from "./hook-settings.js";
import { syncTools } from "./tools-sync.js";

const HOOK_KEY = "benni.cockpit.hook";
const CHECK_ICON = "mods/workspace-chrome/check.svg";
const CLOSE_ICON = "mods/pane/close.svg";
const SKELETON_PULSE = { from: 1, to: 0.5, period: 1200 };

const reasonOf = (error) => error?.message ?? String(error);

/**
 * Adds the Cockpit's SessionStart entry to this computer's Claude settings (role "hook"). The files
 * are the ones the worker found (shared "benni.cockpit.hook"); each is backed up beside itself first.
 */
export class HookDialog {
  init(_cx) {
    this.choices = new Map(); // path -> checked, once the person changed it
    this.phase = "choose"; // choose, busy, done
    this.results = [];
    if (checking()) return;
    run("benni-cockpit.check-hook");
  }

  settingsFiles() {
    const dirs = shared(HOOK_KEY)?.[""]?.dirs;
    return Array.isArray(dirs) ? dirs : null;
  }

  isChosen(file) {
    if (file.installed || file.error) return false;
    return this.choices.get(file.path) ?? true;
  }

  async installInto(path) {
    try {
      const text = await readTextFile(path);
      if (text === null) return { ok: false, reason: "fichier introuvable" };
      const plan = settingsWithHookText(text, appHome());
      if (plan.state === "already") return { ok: true, already: true };
      if (plan.state === "refused") return { ok: false, reason: plan.reason };
      const backup = backupPathOf(path, new Date());
      if ((await readTextFile(backup)) === null) await writeTextFile(backup, text, null);
      await writeTextFile(path, plan.text, text);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: reasonOf(error) };
    }
  }

  install(files, cx) {
    const chosen = files.filter((file) => this.isChosen(file));
    if (chosen.length === 0 || this.phase !== "choose") return;
    this.phase = "busy";
    cx.notify();
    cx.spawn(async (cx) => {
      let toolMissing = null;
      try {
        await syncTools(null);
      } catch (error) {
        toolMissing = `script du hook non copié : ${reasonOf(error)}`;
      }
      const results = [];
      for (const file of chosen) {
        results.push({ path: file.path, ...(toolMissing ? { ok: false, reason: toolMissing } : await this.installInto(file.path)) });
      }
      this.results = results;
      this.phase = "done";
      run("benni-cockpit.check-hook");
      cx.notify();
    });
  }

  close() {
    closeOverlay(props().overlay);
  }

  checkbox(on, t) {
    return h_flex().size(14).flex_none().items_center().justify_center().rounded(4).border_1()
      .border_color(on ? t.accent : t.input).bg(on ? t.accent : t.popover)
      .when(on, (el) => el.child(svg(CHECK_ICON).size(10).text_color(t.accent_foreground)));
  }

  fileRow(file, t) {
    const locked = Boolean(file.installed || file.error);
    const on = this.isChosen(file);
    return h_flex().id(`hook-file-${file.path}`).h(28).px(6).gap(8).items_center().rounded(7)
      .when(locked, (el) => el.opacity(0.6))
      .when(!locked, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.selected))
        .on_click((_e, cx) => { this.choices.set(file.path, !on); cx.notify(); }))
      .child(this.checkbox(on, t))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).child(homeRelative(file.path, home())))
      .when(file.installed, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("déjà installé")))
      .when(Boolean(file.error), (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(file.error)));
  }

  resultRow(result, t) {
    return h_flex().h(24).px(6).gap(6).items_center().text_size(11.5)
      .child(div().flex_none().text_color(result.ok ? t.done : t.ansi1).child(result.ok ? "✓" : "✗"))
      .child(div().flex_1().min_w(0).truncate().text_color(result.ok ? t.foreground : t.ansi1)
        .child(result.ok ? homeRelative(result.path, home()) : `${homeRelative(result.path, home())} : ${result.reason}`))
      .when(Boolean(result.already), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("déjà installé")));
  }

  textButton(id, label, kind, t, onPress, { disabled = false } = {}) {
    const primary = kind === "primary";
    return h_flex().id(id).h(28).px(12).flex_none().items_center().rounded(7).border_1().text_size(12).font_medium()
      .border_color(primary ? t.accent : t.input).bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : t.foreground)
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el.cursor_pointer()
        .hover((s) => (primary ? s.opacity(0.9) : s.bg(t.hover)))
        .active((s) => (primary ? s.opacity(0.8) : s.bg(t.selected)))
        .on_click((_e, cx) => onPress(cx)))
      .child(label);
  }

  body(files, t) {
    if (this.phase === "done") return v_flex().gap(2).children(this.results.map((result) => this.resultRow(result, t)));
    if (files === null) return div().h(28).mx(6).rounded(7).bg(t.hover).loop("opacity", SKELETON_PULSE);
    if (files.length === 0) {
      return div().px(6).text_size(11.5).text_color(t.muted).whitespace_normal()
        .child("Aucun settings.json dans ~/.claude ni dans un dossier ~/.claude-*.");
    }
    return v_flex().gap(2).children(files.map((file) => this.fileRow(file, t)));
  }

  footer(files, t) {
    if (this.phase === "done") {
      const installed = this.results.some((result) => result.ok);
      return v_flex().gap(12)
        .when(installed, (el) => el.child(div().text_size(12).whitespace_normal().child("Installé. Les prochaines sessions Claude suivront le contrat.")))
        .child(h_flex().justify_end().child(this.textButton("hook-close", "Fermer", "primary", t, () => this.close())));
    }
    const busy = this.phase === "busy";
    const nothingChosen = !files || !files.some((file) => this.isChosen(file));
    const backupName = backupPathOf("settings.json", new Date());
    return v_flex().gap(12)
      .child(div().text_size(11).text_color(t.dim).whitespace_normal().child(`Une copie de chaque fichier est gardée à côté (${backupName}).`))
      .child(h_flex().justify_end().gap(8)
        .child(this.textButton("hook-cancel", "Annuler", "plain", t, () => this.close(), { disabled: busy }))
        .child(this.textButton("hook-install", busy ? "Installation…" : "Installer", "primary", t, (cx) => this.install(files, cx), { disabled: busy || nothingChosen })));
  }

  render() {
    const t = theme();
    const files = this.settingsFiles();
    return v_flex().id("cockpit-hook").size_full().min_h(0).px(20).pt(18).pb(16).gap(12).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().text_size(15).font_semibold().child("Installer le suivi des agents"))
        .child(h_flex().id("hook-dialog-close").size(22).flex_none().items_center().justify_center().rounded(6).text_color(t.dim)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).active((s) => s.bg(t.selected))
          .tooltip("Fermer").on_click(() => this.close()).child(svg(CLOSE_ICON).size(14))))
      .child(div().text_size(12).text_color(t.muted).whitespace_normal()
        .child("Un hook SessionStart sera ajouté à ces réglages Claude Code. Il ne fait rien hors d'un terminal Herdr."))
      .child(v_flex().id("hook-files").flex_1().min_h(0).overflow_y_scroll().child(this.body(files, t)))
      .child(this.footer(files, t));
  }
}

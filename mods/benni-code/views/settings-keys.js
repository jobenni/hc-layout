// Herdr's shortcuts: found, changed and turned off here. Each change rewrites keys.json, one key at a time.

import { div } from "gpui-kit";
import { h_flex, v_flex, InputState } from "gpui-base";
import { appHome, exec, keys, notify, readTextFile, writeTextFile } from "herdr";
import { button, kbd, label, notice } from "../ui/controls.js";
import { icon } from "../ui/icons.js";
import { actionLabel, changedKeys, chordOf, keyConflicts, keyGroups, keySigns } from "./settings-model.js";
import { note, settingsGroup, textBox } from "./settings-page.js";

const ROWS_FIRST = 40;
const NO_SECTION = "";
const KEYS_FILE = () => `${appHome()}/keys.json`;

export class KeyEditor {
  /** The binding being changed: { section, keys, action }, or null. */
  edited = null;
  /** The section unfolded; null: the first one. */
  section = null;
  rowsShown = ROWS_FIRST;

  open(binding, cx) {
    this.edited = binding;
    this.field = InputState.new({ value: binding.keys, placeholder: "cmd-shift-k" });
    this.field.on("change", (_event, cx) => cx.notify());
    this.field.on("submit", (_event, cx) => this.save(cx));
    cx.timer.after(30, () => this.field?.focus());
    cx.notify();
  }

  close(cx) {
    this.edited = null;
    cx.notify();
  }

  /** `to` null turns the shortcut off. */
  write(to, cx) {
    const { section, keys: from } = this.edited;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(KEYS_FILE());
        await writeTextFile(KEYS_FILE(), changedKeys(text, { section, from, to }), text);
        this.edited = null;
      } catch (error) {
        notify({ title: "Le raccourci n'a pas changé", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }

  save(cx) {
    const chord = chordOf(this.field.value());
    if (chord !== null && chord !== this.edited.keys) this.write(chord, cx);
  }

  editor(t) {
    const chord = chordOf(this.field.value());
    const taken = chord === null || chord === this.edited.keys ? [] : keyConflicts(keys(), this.edited.section, chord);
    return v_flex().id("key-editor").w_full().px(16).py(10).gap(8).bg(t.accent)
      .child(h_flex().gap(8).items_center().child(textBox(this.field, t, { width: 180 })).child(chord === null ? note("Des noms joints par des tirets, comme cmd-shift-k", t) : kbd(keySigns(chord), t)).child(div().flex_1())
        .child(button("key-off", "Désactiver", "ghost", t, (cx) => this.write(null, cx), { height: 24 })).child(button("key-cancel", "Annuler", "ghost", t, (cx) => this.close(cx), { height: 24 }))
        .child(button("key-save", taken.some(({ isSame }) => isSame) ? "Remplacer" : "Enregistrer", "primary", t, (cx) => this.save(cx), { height: 24, disabled: chord === null || chord === this.edited.keys })))
      .children(taken.map(({ title, action, isSame }, index) => notice(`key-taken-${index}`, isSame ? `Cette touche fait déjà « ${actionLabel(action)} » : elle le perdra.` : `Cette touche fait aussi « ${actionLabel(action)} » (${title.toLowerCase()}). La section la plus précise l'emporte.`, "warning", t)));
  }

  /** One section at a time, the first match first: Herdr cuts a render that takes too long, and there are hundreds of keys. */
  render(page, t) {
    const query = page.fields.keys.value();
    const groups = keyGroups(keys(), query);
    const openGroup = groups.find(({ id }) => id === this.section) ?? (this.section === NO_SECTION ? null : groups[0]);
    const open = button("open-keys", "Ouvrir keys.json", "outline", t, () => exec("open", ["-t", KEYS_FILE()]), { icon: "file-code" });
    return [
      h_flex().w_full().gap(8).child(div().flex_1().min_w(0).child(textBox(page.fields.keys, t, { glyph: "search" }))).child(open),
      groups.length === 0 ? note("Aucun raccourci trouvé.", t) : settingsGroup("keys", "Raccourcis", t, { rows: groups.flatMap((group) => {
        const isOpen = group === openGroup;
        return [
          h_flex().id(`keys-section-${group.id}`).w_full().h(40).px(16).gap(8).items_center().cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_event, cx) => { this.section = isOpen ? NO_SECTION : group.id; this.rowsShown = ROWS_FIRST; cx.notify(); })
            .child(icon(isOpen ? "chevron-down" : "chevron-right", 13, t.faint)).child(label(group.title).font_medium()).child(note(String(group.rows.length), t)),
          ...(isOpen ? this.rows(group, t) : []),
        ];
      }) }),
      note("Un clic sur une touche la change. Herdr relit keys.json dès qu'il est enregistré.", t),
    ];
  }

  rows(group, t) {
    const left = group.rows.length - this.rowsShown;
    const isEdited = (one) => this.edited?.section === group.id && this.edited.keys === one;
    return [
      ...group.rows.slice(0, this.rowsShown).flatMap((row, index) => [
        h_flex().id(`key-${group.id}-${index}`).w_full().min_h(38).px(16).gap(12).items_center().tooltip(row.action).child(label(row.label))
          .child(h_flex().gap(6).flex_none().children(row.keys.map((one) => kbd(keySigns(one), t).id(`key-change-${group.id}-${one}`).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_event, cx) => this.open({ section: group.id, keys: one, action: row.action }, cx))))),
        ...(row.keys.some(isEdited) ? [this.editor(t)] : []),
      ]),
      ...(left > 0 ? [h_flex().w_full().py(8).justify_center().child(button("keys-more", `Afficher la suite (${left})`, "ghost", t, (cx) => { this.rowsShown += ROWS_FIRST; cx.notify(); }, { height: 24 }))] : []),
    ];
  }
}

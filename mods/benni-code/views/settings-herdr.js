// The part of the settings that is Herdr's: its settings.json, changed one key at a time, and what it runs with.

import { appHome, notify, readTextFile, writeTextFile } from "herdr";
import { changedSettings } from "./settings-model.js";

const SETTINGS_FILE = () => `${appHome()}/settings.json`;

export class HerdrSettings {
  /** What the file says, null until read. */
  value = null;

  load(cx) {
    cx.spawn(async (cx) => {
      this.value = JSON.parse(await readTextFile(SETTINGS_FILE()) || "{}");
      cx.notify();
    });
  }

  /** Written only over the text it was read from: a change made elsewhere in between wins, and this one says so. */
  change(change, cx) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(SETTINGS_FILE());
        const next = changedSettings(text, change);
        await writeTextFile(SETTINGS_FILE(), next, text);
        this.value = JSON.parse(next);
      } catch (error) {
        notify({ title: "Le réglage n'a pas été enregistré", body: error.message, level: "error" });
      }
      cx.notify();
    });
  }
}

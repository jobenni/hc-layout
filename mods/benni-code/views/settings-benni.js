// The settings of the benni layout, reached from here too: its own dialog (mods/benni-settings) opens on the section asked.

import { openOverlay, setShared } from "herdr";
import { button } from "../ui/controls.js";
import { settingsGroup } from "./settings-page.js";

/** Read by mods/benni-settings when it opens. */
const ASKED_SECTION_KEY = "benni.settings.section";

function openBenniSettings(section) {
  setShared(ASKED_SECTION_KEY, section);
  openOverlay({ mod: "benni-settings", kind: "dialog", width: 680, height: 460 });
}

const DIALOG_SECTIONS = [
  { row: "benni-workspaces", section: "workspaces", detail: "Les groupes de spaces de la barre latérale de Benni, par machine." },
  { row: "benni-wsl", section: "wsl", detail: "Travailler dans une distribution Linux depuis Windows." },
];

export const benniPanel = (page, t) => [settingsGroup("benni", "Réglages de Benni", t, {
  description: "Les mêmes que dans le layout Benni : un changement vaut pour les deux.",
  rows: DIALOG_SECTIONS.map(({ row, section, detail }) => page.row(row, detail, button(`open-${row}`, "Ouvrir", "outline", t, () => openBenniSettings(section)), t)),
})];

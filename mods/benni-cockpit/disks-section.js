import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { ICONS, sectionTitle, bar } from "./ui.js";

const ROW_HEIGHT = 24;
const NAME_WIDTH = 96;
const NUMBER_WIDTH = 52;
const LOADING_PULSE = { from: 1, to: 0.5, period: 1200 };

const levelTint = (level, t) => ({ ok: t.ansi2, low: t.ansi3, critical: t.ansi1 })[level];

function track(row, t, { pulse }) {
  if (row.state === "read") return bar(`cockpit-disk-bar-${row.key}`, row.usedPercent, t, { fill: levelTint(row.level, t) });
  const empty = div().flex_1().min_w(0).h(4).rounded_full();
  if (row.state === "offline") return empty.border_1().border_dashed().border_color(t.border);
  if (row.state === "loading" && pulse) return empty.bg(t.hover).loop("opacity", LOADING_PULSE);
  return empty.bg(t.hover);
}

function figure(row, t) {
  const box = div().min_w(NUMBER_WIDTH).flex_none().text_right().text_size(11.5).text_color(t.dim);
  if (row.state === "offline") return box.text_size(11).child("hors ligne");
  if (row.state === "loading") return box.child("…");
  if (row.state === "failed") return box.child("?");
  if (row.level === "ok") return box.text_color(t.muted).child(row.freeText);
  return box.text_color(levelTint(row.level, t)).when(row.level === "critical", (el) => el.font_semibold()).child(row.freeText);
}

function diskRow(row, t, options) {
  return h_flex().id(`cockpit-disk-${row.key}`).h(ROW_HEIGHT).flex_none().px(16).gap(8).items_center()
    .when(Boolean(row.tooltip), (el) => el.tooltip(row.tooltip))
    .child(div().w(NAME_WIDTH).flex_none().truncate().text_size(11.5).text_color(row.state === "offline" ? t.dim : t.muted).child(row.name))
    .child(track(row, t, options))
    .child(figure(row, t));
}

/**
 * The Cockpit's pinned Disques footer (design §11): a row per machine from disk.js's diskRows, the
 * bar filled with the used share and tinted by the free space. `pulse`: a first read has lasted
 * long enough for its track to pulse.
 */
export function disksSection({ rows, staleText }, t, { pulse }) {
  const stale = staleText ? div().pr(8).text_size(10.5).text_color(t.dim).child(staleText) : null;
  return v_flex().id("cockpit-disks").flex_none().pb(8)
    .child(sectionTitle("Disques", t, { icon: ICONS.hardDrive, right: stale }))
    .children(rows.map((row) => diskRow(row, t, { pulse })));
}

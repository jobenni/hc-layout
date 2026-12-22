// Repeated from benni-spaces main.js (spaceMark, routinesMark and MARK; Herdr refuses imports between mods),
// drawn at the Cockpit's 12 px: test/benni-cockpit/space-mark-copy.test.js keeps MARK identical.

import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { shared, theme, layoutOptions } from "herdr";

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

export const SPACE_MARK_SIZE = 12;
const LETTER_SIZE = 8;
const DOT_SIZE = 6;
const RADIUS = 3;

// The spaces benni-routines runs its routines in, one per machine (shared("benni.machines.routines")).
const routinesSpaceIds = () => new Set(Object.values(shared("benni.machines.routines") ?? {}).map((store) => store?.spaceId).filter(Boolean));

const routinesMark = (t) => h_flex().size(SPACE_MARK_SIZE).flex_none().rounded(RADIUS).bg(t.raised).items_center().justify_center()
  .child(svg("mods/workspace-chrome/clock.svg").size(SPACE_MARK_SIZE * 0.67).text_color(t.muted));

/** A space's letter on its color, or only a dot of its color when Settings › Look › Marque des spaces says so. */
export function spaceMark(spaceId, name) {
  const t = theme();
  if (spaceId && routinesSpaceIds().has(spaceId)) return routinesMark(t);
  const color = (shared("space.colors") ?? {})[spaceId] ?? "ansi6";
  const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
  if (layoutOptions().space_marks === "color") {
    return h_flex().size(SPACE_MARK_SIZE).flex_none().items_center().justify_center().child(div().size(DOT_SIZE).rounded(RADIUS).bg(fill));
  }
  return h_flex().size(SPACE_MARK_SIZE).flex_none().rounded(RADIUS).bg(fill).items_center().justify_center()
    .text_size(LETTER_SIZE).font_bold().text_color("#ffffff").child([...(name ?? "")][0]?.toUpperCase() ?? "?");
}

// Lucide icons (icons/LICENSE-lucide.txt), by file name: icon("git-branch", 14, t.muted).

import { svg } from "gpui-kit";

export const iconPath = (name) => `mods/benni-code/icons/${name}.svg`;

/** A one-color icon; without `color` it takes the text color around it. */
export function icon(name, size = 16, color = null) {
  return svg(iconPath(name)).size(size).flex_none().when(color !== null, (el) => el.text_color(color));
}

/** The turning ring of anything at work. */
export const spinner = (size = 14, color = null) => icon("loader-circle", size, color).spin(900);

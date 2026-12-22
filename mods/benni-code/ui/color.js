/** `color` (#rrggbb or #rrggbbaa) at `alpha` (0 to 1) of its own opacity. */
export function withAlpha(color, alpha) {
  const own = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
  return color.slice(0, 7) + Math.round(own * alpha * 255).toString(16).padStart(2, "0");
}

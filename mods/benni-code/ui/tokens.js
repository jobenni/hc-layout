// The look every view draws with: colors by role in light and dark, and the shared sizes.
// Values follow the reference app's stylesheet (MIT, Copyright (c) 2026 T3 Tools Inc., see ui/LICENSE-reference.txt).

import { settings, theme } from "herdr";
import { withAlpha } from "./color.js";
import { oncePerTurn } from "./per-turn.js";

const WHITE = "#ffffff";

const DARK = {
  background: "#17191d",
  card: "#1f2227",
  popover: "#1f2227",
  message: "#2a2d33",
  foreground: "#f5f5f5",
  muted: "#a1a1a1",
  faint: "#8f8f8f",
  accent: withAlpha(WHITE, 0.06),
  hover: withAlpha(WHITE, 0.08),
  pressed: withAlpha(WHITE, 0.12),
  border: withAlpha(WHITE, 0.08),
  borderSoft: withAlpha(WHITE, 0.055),
  borderStrong: withAlpha(WHITE, 0.14),
  input: withAlpha(WHITE, 0.11),
  primary: "#346bf1",
  primaryForeground: WHITE,
  sidebar: "#17191d",
  sidebarForeground: "#f1f3f7",
  sidebarHover: withAlpha(WHITE, 0.08),
  sidebarActive: withAlpha(WHITE, 0.11),
  sidebarSelected: withAlpha(WHITE, 0.07),
  info: "#51a2ff",
  success: "#00d492",
  warning: "#ffb900",
  error: "#ff6467",
  question: "#a3b3ff",
  added: "#00d492",
  removed: "#ff6467",
  code: "#1c1e23",
};

const LIGHT = {
  background: "#fcfcfc",
  card: WHITE,
  popover: WHITE,
  message: "#ebebed",
  foreground: "#18181b",
  muted: "#71717b",
  faint: "#8a8a93",
  accent: "#f4f4f5",
  hover: withAlpha("#000000", 0.045),
  pressed: withAlpha("#000000", 0.08),
  border: "#e4e4e7",
  borderSoft: withAlpha("#e4e4e7", 0.65),
  borderStrong: "#d4d4d8",
  input: "#d4d4d8",
  primary: "#1b4ed8",
  primaryForeground: WHITE,
  sidebar: "#fafafa",
  sidebarForeground: "#18181b",
  sidebarHover: withAlpha("#000000", 0.04),
  sidebarActive: WHITE,
  sidebarSelected: WHITE,
  info: "#1447e6",
  success: "#007a55",
  warning: "#bb4d00",
  error: "#c10007",
  question: "#4f39f6",
  added: "#007a55",
  removed: "#c10007",
  code: "#fdfdfd",
};

const LIGHT_FROM = 128;

const themeNow = oncePerTurn(theme);
const settingsNow = oncePerTurn(settings);

/** Whether the theme shown is dark, whichever mode the system is in: Herdr draws tables and fields with that theme. */
export function isDark() {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(themeNow().background.slice(at, at + 2), 16));
  return 0.299 * red + 0.587 * green + 0.114 * blue < LIGHT_FROM;
}

/** The colors for the theme shown now. Call it in render: it follows light and dark. */
export function tokens() {
  return isDark() ? DARK : LIGHT;
}

/** The monospace face: the terminals'. */
export const monoFont = () => String(settingsNow().font_family ?? settingsNow().font ?? "JetBrains Mono");

/** Window px (events, on_size_change) → the px a view writes. */
export const zoomOf = () => Number(settingsNow().zoom) || 1;

export const TOPBAR_HEIGHT = 52;
export const CHAT_WIDTH = 736;
export const DETAILS_WIDTH = 280;
export const RADIUS = { sm: 4, md: 6, lg: 8, xl: 12, card: 16 };
export const TEXT = { tiny: 10, small: 11, note: 12, row: 13, body: 14, title: 26 };
export const BODY_LINE = "22px";
export const CODE_LINE = "18px";

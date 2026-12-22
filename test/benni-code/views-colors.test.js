import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { host } from "./views-host.js";
const { tokens } = await import("../../mods/benni-code/ui/tokens.js");

const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255);
const luminance = (color) => { const [r, g, b] = channels(color).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };
const SURFACES = ["background", "sidebar", "card", "popover", "message", "code"];
const opaque = (color) => color.length === 7;
const themeFile = (name) => JSON.parse(readFileSync(new URL(`../../themes/${name}.json`, import.meta.url), "utf8"));

for (const [name, dark, file] of [["dark", true, "t3-code"], ["light", false, "t3-code-light"]]) {
  test(`${name}: text reads on every surface, and Herdr's own theme has the same grounds`, () => {
    host.dark = dark;
    const t = tokens();
    host.dark = true;
    for (const surface of SURFACES.filter((one) => opaque(t[one]))) {
      assert.ok(contrast(t.foreground, t[surface]) >= 7, `foreground on ${surface}`);
      assert.ok(contrast(t.muted, t[surface]) >= 4, `muted on ${surface}: ${contrast(t.muted, t[surface]).toFixed(2)}`);
      assert.ok(contrast(t.faint, t[surface]) >= 2.8, `faint on ${surface}: ${contrast(t.faint, t[surface]).toFixed(2)}`);
      for (const tone of ["info", "success", "warning", "error", "question"]) assert.ok(contrast(t[tone], t[surface]) >= 3.5, `${tone} on ${surface}: ${contrast(t[tone], t[surface]).toFixed(2)}`);
      if (dark) assert.ok(luminance(t[surface]) >= luminance(t.background), `${surface} is darker than the background`);
    }
    const theme = themeFile(file);
    assert.equal(theme.background, t.background);
    assert.equal(theme.colors.popover, t.popover);
    assert.equal(theme.colors.surface, t.card);
  });
}

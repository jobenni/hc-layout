// Herdr stood in for by plain objects, so a screen runs under Node: elements record what they were given,
// exec really runs its program. `mountScreen` gives a live screen; `textOf` what a render shows.

import { registerHooks } from "node:module";
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const MODULES = {
  "gpui-kit": ["View", "div", "svg", "image", "PathBuilder"],
  "gpui-base": ["h_flex", "v_flex", "Popup", "Scrollbar", "Input", "InputState", "Textarea", "TextareaState", "TextView", "ScrollHandle"],
  herdr: ["appHome", "checking", "closeOverlay", "exec", "focused", "hc", "home", "layout", "nextCommand", "notify", "openOverlay", "panes", "pickFiles", "pickFolder", "playSound", "props", "readTextFile", "run", "setBadge", "setShared", "setWindowTitle", "settings", "shared", "terminals", "theme", "themes", "updates", "window", "writeTextFile"],
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(MODULES, specifier)) return { url: `herdr-stub:${specifier}`, shortCircuit: true };
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!url.startsWith("herdr-stub:")) return next(url, context);
    const name = url.slice("herdr-stub:".length);
    return { format: "module", shortCircuit: true, source: `const host = globalThis.herdrStub[${JSON.stringify(name)}];\n${MODULES[name].map((one) => `export const ${one} = host.${one};`).join("\n")}` };
  },
});

/** An element: `calls` are the builder methods used on it, `children` what it holds. Using one twice throws, as in Herdr. */
class Element {
  constructor(kind, args) {
    this.kind = kind;
    this.args = args;
    this.calls = [];
    this.children = [];
    this.used = false;
  }
}
function adopt(parent, child) {
  if (child === undefined || child === null) throw new Error(`${parent.kind}: an empty child`);
  if (child.isElement) {
    if (child.target.used) throw new Error(`${parent.kind}: an element used twice`);
    child.target.used = true;
  }
  parent.children.push(child);
}
export function element(kind, ...args) {
  const target = new Element(kind, args);
  const proxy = new Proxy(target, {
    get(_target, name) {
      if (name === "isElement") return true;
      if (name === "target") return target;
      if (typeof name === "symbol" || name === "then") return undefined;
      return (...given) => {
        if (name === "when") return given[0] ? given[1](proxy) : proxy;
        if (name === "map") return given[0](proxy);
        if (name === "child" || name === "content") adopt(target, given[0]);
        else if (name === "children") for (const child of given[0]) adopt(target, child);
        else if (["hover", "active", "focus"].includes(name)) given[0](element("style"));
        else target.calls.push([name, ...given]);
        return proxy;
      };
    },
  });
  return proxy;
}

class TextState {
  constructor({ value = "", placeholder = "" } = {}) { this.text = value; this.placeholder = placeholder; this.handlers = {}; this.range = { start: value.length, end: value.length }; this.isFocused = false; }
  value() { return this.text; }
  set_value(text) { this.text = text; this.range = { start: text.length, end: text.length }; }
  selected_range() { return this.range; }
  set_selected_range(range) { this.range = range; }
  replace_range_with_token(range, token) { this.tokens = [...(this.tokens ?? []), { range, token }]; }
  set_auto_grow() {}
  set_rows() {}
  focus() { this.isFocused = true; }
  blur() { this.isFocused = false; this.handlers.blur?.({}, context()); }
  on(event, handler) { this.handlers[event] = handler; return true; }
  type(text) { this.set_value(this.text + text); this.handlers.change?.({}, context()); }
  /** Enter, as Herdr's text area does it: the line break first, then the event. */
  enter(event = {}) { this.type("\n"); this.handlers.submit?.(event, context()); }
}

export const host = { shown: 0, notified: [], ran: [], opened: [], layout: null, dark: true, timers: new Set(), failures: [], listeners: new Map(),
  /** Screen → its answer to every command of the mod but « moved », which goes to `listeners`. */
  commands: new Map(), sounds: [], badge: null, title: null, shared: new Map(), closed: [], overlays: [], active: true };

export function context() {
  return {
    notify: () => { host.shown += 1; },
    stop_propagation() {},
    bind_keys: (bindings) => bindings.length,
    open_url: (url) => { host.opened.push(url); },
    focus_handle: () => ({ focus() { host.keyboard = this; }, is_focused() { return host.keyboard === this; }, release: () => true }),
    read_from_clipboard: () => host.copied,
    write_to_clipboard: (text) => { host.copied = text; },
    sleep: (ms = 0) => new Promise((resolve) => { const timer = setTimeout(resolve, ms); timer.unref(); }),
    spawn: (body) => { Promise.resolve(body(context())).catch((error) => { host.failures.push(error); }); },
    new: (Class, given) => {
      const view = new Class(given);
      view.init?.(given, context());
      return { view, set_props: (next) => view.update?.(next), release: () => true };
    },
    timer: {
      every: (ms, handler) => { const timer = setInterval(() => handler(context()), ms); timer.unref(); host.timers.add(timer); },
      after: (ms, handler) => { setTimeout(() => handler(context()), ms).unref(); },
    },
  };
}

const run = (command, args, options = {}) => new Promise((resolve) => {
  execFile(command, args, { cwd: options.cwd, timeout: options.timeout }, (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
});
function hearCommand(name) {
  if (name === "benni-code.moved") for (const listener of host.listeners.values()) setTimeout(listener, 0);
  else if (name.startsWith("benni-code.")) for (const listener of host.commands.values()) setTimeout(() => listener(name.slice("benni-code.".length)), 0);
}
const states = { new: (options) => new TextState(options) };
const pathBuilder = () => { const path = new Proxy({}, { get: (_target, name) => () => (name === "build" ? {} : path) }); return path; };
const storage = new Map();

globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => { storage.set(key, String(value)); }, removeItem: (key) => { storage.delete(key); } };
globalThis.window = { paint_path: () => element("path") };
globalThis.herdrStub = {
  "gpui-kit": { View: class {}, div: () => element("div"), svg: (path) => element("svg", path), image: (path) => element("image", path), PathBuilder: { stroke: pathBuilder, fill: pathBuilder } },
  "gpui-base": {
    h_flex: () => element("h_flex"), v_flex: () => element("v_flex"), Popup: { new: (id, trigger) => element("popup", id).child(trigger) },
    Scrollbar: { vertical: (id) => element("scrollbar", id) }, Input: { new: (state) => element("input", state) }, Textarea: { new: (state) => element("textarea", state) },
    InputState: states, TextareaState: states, TextView: { markdown: (id, text) => element("markdown", id, text) },
    ScrollHandle: { new: () => ({ offset: () => ({ x: 0, y: 0 }), content_size: () => ({ width: 0, height: 0 }), viewport_size: () => ({ width: 0, height: 0 }), scroll_to_item: (index) => { host.scrolledTo = index; } }) },
  },
  herdr: {
    appHome: () => host.home ?? "/nowhere", checking: () => false, exec: run, hc: (args) => { host.ran.push(["hc", args]); return Promise.resolve({ code: 0, stdout: "", stderr: "" }); }, home: () => "/Users/exemple",
    layout: () => host.layout, nextCommand: () => new Promise(() => {}), notify: (one) => { host.notified.push(one); return ""; }, pickFiles: async () => null, pickFolder: async () => host.pickedFolder ?? null, props: () => ({}),
    run: (name, args) => { host.ran.push([name, args]); hearCommand(name); return null; }, settings: () => ({ dark: host.dark, zoom: 1 }), terminals: () => host.terminals ?? [], panes: () => host.panes ?? [], themes: () => host.themes ?? [], updates: () => host.updates ?? { app: { available: null, ready: null } }, readTextFile: async (path) => readFile(path, "utf8").catch(() => null), theme: () => ({ background: host.dark ? "#17191d" : "#fcfcfc" }), window: () => ({ platform: "macos", visible: true, active: host.active, fullscreen: false }),
    closeOverlay: (id) => { host.closed.push(id); return null; }, openOverlay: (spec) => { host.overlays.push(spec); return `overlay-${host.overlays.length}`; }, focused: () => null,
    playSound: (sound) => { host.sounds.push(sound); return null; }, setBadge: (text) => { host.badge = text; return null; }, setWindowTitle: (title) => { host.title = title; return null; },
    shared: (key) => host.shared.get(key), setShared: (key, value) => { host.shared.set(key, value); return null; },
    writeTextFile: async (path, text) => { await writeFile(path, text); return null; },
  },
};

/** The layout is read once per turn (ui/per-turn.js): await this after changing host.layout in the middle of a test. */
export const turnEnd = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Every text a render shows, in order, retained rows included. */
export function textOf(shown) {
  if (shown === null || shown === undefined) return [];
  if (!shown.isElement) return shown.view ? textOf(shown.view.render(context())) : [String(shown)];
  const own = shown.target.kind === "markdown" ? [shown.target.args[1]] : shown.target.kind === "input" || shown.target.kind === "textarea" ? [shown.target.args[0].value() || shown.target.args[0].placeholder] : [];
  return [...own, ...shown.target.children.flatMap((child) => textOf(child))];
}

/** The first element with that id, looking into retained rows too. */
export function find(shown, id) {
  if (!shown?.isElement) return shown?.view ? find(shown.view.render(context()), id) : null;
  if (shown.target.calls.some(([name, value]) => name === "id" && value === id)) return shown;
  for (const child of shown.target.children) { const found = find(child, id); if (found) return found; }
  return null;
}
/** The innermost clickable element that shows exactly that text. */
export function findByText(shown, text) {
  if (!shown?.isElement) return null;
  for (const child of shown.target.children) { const found = findByText(child, text); if (found) return found; }
  return shown.target.calls.some(([name]) => name === "on_click") && textOf(shown).includes(text) ? shown : null;
}
export const click = (shown, event = { click_count: 1 }) => shown.target.calls.find(([name]) => name === "on_click")[1](event, context());

export async function eventually(check, what = "the condition", within = 12000) {
  const end = Date.now() + within;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`${what} did not come. ${host.failures.map((error) => error.stack).join("\n")}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

export const shortFolder = (name) => `/tmp/bf-${createHash("md5").update(name + process.pid).digest("hex").slice(0, 8)}`;

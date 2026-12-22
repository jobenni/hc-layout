import { test } from "node:test";
import assert from "node:assert/strict";
import { findNode, openStateStep } from "../../mods/benni-cockpit/open-state.js";

const layoutWith = (cockpit) => ({
  id: "root",
  children: [{ id: "work", children: [{ id: "work-body", children: [{ id: "main" }, { id: "panel", hidden: true }, ...(cockpit ? [cockpit] : [])] }] }],
});

test("a node is found by id anywhere in the layout tree", () => {
  assert.deepEqual(findNode(layoutWith({ id: "cockpit", hidden: false }), "cockpit"), { id: "cockpit", hidden: false });
  assert.equal(findNode(layoutWith(null), "cockpit"), null);
  assert.equal(findNode(null, "cockpit"), null);
});

test("at start, a saved open state that the layout lost is applied again before anything is mirrored", () => {
  assert.deepEqual(openStateStep({ saved: true, node: { id: "cockpit", hidden: true }, restored: false }), { command: "layout.show", publish: null, restored: true });
  assert.deepEqual(openStateStep({ saved: false, node: { id: "cockpit" }, restored: false }), { command: "layout.hide", publish: null, restored: true });
});

test("at start, a layout that kept its state, or nothing saved yet, only mirrors", () => {
  assert.deepEqual(openStateStep({ saved: true, node: { id: "cockpit" }, restored: false }), { command: null, publish: null, restored: true });
  assert.deepEqual(openStateStep({ saved: undefined, node: { id: "cockpit", hidden: true }, restored: false }), { command: null, publish: false, restored: true });
});

test("after the start, each toggle seen is mirrored once", () => {
  assert.deepEqual(openStateStep({ saved: false, node: { id: "cockpit" }, restored: true }), { command: null, publish: true, restored: true });
  assert.deepEqual(openStateStep({ saved: true, node: { id: "cockpit" }, restored: true }), { command: null, publish: null, restored: true });
});

test("a layout without the Cockpit changes nothing and waits", () => {
  assert.deepEqual(openStateStep({ saved: true, node: null, restored: false }), { command: null, publish: null, restored: false });
});

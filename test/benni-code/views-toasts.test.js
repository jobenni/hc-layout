import { test } from "node:test";
import assert from "node:assert/strict";
import "./views-host.js";
const { STACK_MAX, stillShown, threadOfToast, toastPlace, withToast } = await import("../../mods/benni-code/views/toasts-model.js");

const NOW = 1_000_000;
const given = (title, extra = {}) => ({ id: title, title, ...extra });

test("the newest is on top, the stack is capped, and the same words show once", () => {
  const stack = ["a", "b", "c", "d", "b"].reduce((all, title) => withToast(all, given(title), NOW), []);
  assert.deepEqual(stack.map(({ title }) => title), ["b", "d", "c"]);
  assert.equal(stack.length, STACK_MAX);
});

test("a failure stays longer than a success, and each goes at its time", () => {
  const stack = withToast(withToast([], given("échec", { level: "error" }), NOW), given("fait", { level: "success" }), NOW);
  assert.deepEqual(stillShown(stack, NOW + 5000).map(({ title }) => title), ["échec"]);
  assert.deepEqual(stillShown(withToast([], given("court", { timeout: 100 }), NOW), NOW + 101), []);
});

test("the stack stays off the details card and the composer, whatever the width", () => {
  const wide = toastPlace({ sidebar: 272, chat: 1400, card: 304 });
  assert.ok(wide.x >= 272 && wide.x + wide.width <= 272 + 1400 - 304);
  const medium = toastPlace({ sidebar: 272, chat: 640, card: 304 });
  assert.ok(medium.x + medium.width <= 272 + 640 - 304, "narrower beside the card");
  const narrow = toastPlace({ sidebar: 272, chat: 420, card: 304 });
  assert.ok(narrow.x + narrow.width <= 272, "on the sidebar when the conversation has no room");
  for (const place of [wide, medium, narrow]) assert.ok(place.y > 52 && place.y < 120, "under the header, far above the composer");
});

test("a notification of Herdr is matched to the thread its terminal runs", () => {
  const threads = [{ id: "x", status: { kind: "elsewhere", terminal: "t12" } }, { id: "y", status: { kind: "idle" } }];
  assert.equal(threadOfToast({ name: "agent.focus", args: { terminal: "t12" } }, threads), "x");
  assert.equal(threadOfToast({ name: "benni-code.open-thread-y" }, threads), "y");
  assert.equal(threadOfToast({ name: "agent.focus", args: { terminal: "t1" } }, threads), null);
  assert.equal(threadOfToast(null, threads), null);
});

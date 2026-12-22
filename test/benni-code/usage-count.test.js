import { after, test } from "node:test";
import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { UsageStore } from "../../mods/benni-code/engine/usage/store.js";
import { costOf, priceTable, Prices } from "../../mods/benni-code/engine/usage/prices.js";
import { calendarOf, lastDays, summaryOf, threadOf } from "../../mods/benni-code/engine/usage/totals.js";

const home = await mkdtemp(join(tmpdir(), "benni-usage-"));
after(() => rm(home, { recursive: true, force: true }));

const NOW = new Date(2026, 11, 22, 15).getTime();
const at = (day, hour = 12) => new Date(2026, 11, day, hour).toISOString();
const answer = ({ id, day = 22, model = "claude-test", usage, ...line }) => `${JSON.stringify({ type: "assistant", cwd: "/work", timestamp: at(day), requestId: `req-${id}`, message: { id, model, usage }, ...line })}\n`;
const tokens = (input, cacheRead, cacheWrite, output, more = {}) => ({ input_tokens: input, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite, output_tokens: output, ...more });

async function put(name, ...lines) {
  const path = join(home, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, lines.join(""));
  return path;
}

const table = priceTable({
  "claude-test": { input_cost_per_token: 1, output_cost_per_token: 10, cache_read_input_token_cost: 0.1, cache_creation_input_token_cost: 2, cache_creation_input_token_cost_above_1hr: 4, provider_specific_entry: { fast: 2 }, input_cost_per_token_above_100k_tokens: 5, output_cost_per_token_above_100k_tokens: 50 },
  "openrouter/maker/model": { input_cost_per_token: 3, output_cost_per_token: 3 },
  "sans-prix": { max_tokens: 10 },
});
const message = (change) => ({ model: "claude-test", input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, calls: 1, fast: false, usOnly: false, ...change });

test("a message counts once, however many lines or transcripts repeat it", async () => {
  const dir = "once/.claude";
  const [parent, fork] = ["aaaa", "bbbb"];
  await put(`${dir}/projects/-work/${parent}.jsonl`,
    answer({ id: "m1", usage: tokens(10, 100, 5, 1) }), answer({ id: "m1", usage: tokens(10, 100, 5, 40) }),
    answer({ id: "m2", model: "<synthetic>", usage: tokens(9, 9, 9, 9) }), "{ une ligne coupée\n",
    `${JSON.stringify({ type: "user", message: { content: 'parle de "usage" et d\'"assistant"' } })}\n`);
  await put(`${dir}/projects/-work/${parent}/subagents/agent-1.jsonl`, answer({ id: "m3", cwd: "/work/tree", usage: tokens(1, 0, 0, 1) }));
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await put(`${dir}/projects/-work/${fork}.jsonl`, answer({ id: "m1", usage: tokens(10, 100, 5, 40) }), answer({ id: "m4", usage: tokens(2, 0, 0, 2) }));

  const store = new UsageStore({ dirs: [join(home, dir)], file: join(home, "once.json"), now: () => NOW });
  await store.refresh();
  const { totals, folders, days } = summaryOf(store.distinct(), table, lastDays(7, NOW));
  assert.equal(totals.messages, 3);
  assert.equal(totals.threads, 2);
  assert.deepEqual(totals.tokens, { input: 13, cacheRead: 100, cacheWrite: 5, output: 43, thinking: 0 });
  assert.equal(days.at(-1).totalTokens, totals.totalTokens);
  assert.deepEqual(folders.map(({ folder }) => folder), ["/work"], "a subagent belongs to its thread's folder");
  assert.equal(threadOf(store.distinct(), table, [parent]).totals.messages, 2);
  assert.equal(threadOf(store.distinct(), table, [fork]).totals.messages, 1, "the copied message stays with the thread that wrote it");
});

test("an advisor's call is counted under its own model, beside the answer", async () => {
  const usage = tokens(4, 0, 0, 20, { iterations: [{ type: "message", input_tokens: 2 }, { type: "advisor_message", model: "claude-advisor", ...tokens(1000, 0, 0, 50) }, { type: "message", input_tokens: 2 }] });
  await put("advisor/projects/-work/cccc.jsonl", answer({ id: "m1", usage }), answer({ id: "m1", usage }));
  const store = new UsageStore({ dirs: [join(home, "advisor")], file: join(home, "advisor.json"), now: () => NOW });
  await store.refresh();
  const { models } = summaryOf(store.distinct(), table, lastDays(7, NOW));
  assert.deepEqual(models.map(({ model, totalTokens }) => [model, totalTokens]), [["claude-advisor", 1050], ["claude-test", 24]]);
});

test("only the bytes added since the last read are read, across restarts", async () => {
  const path = await put("grow/projects/-work/dddd.jsonl", answer({ id: "m1", usage: tokens(1, 0, 0, 0) }));
  const options = { dirs: [join(home, "grow")], file: join(home, "grow.json"), now: () => NOW };
  const first = new UsageStore(options);
  await first.refresh();
  await first.save();

  const store = new UsageStore(options);
  await store.load();
  assert.equal(await store.refresh(), false, "nothing moved");
  const [half, rest] = [answer({ id: "m2", usage: tokens(5, 0, 0, 0) })].flatMap((line) => [line.slice(0, 40), line.slice(40)]);
  const inputs = () => [...store.files.get(path).messages.values()].map(({ input }) => input);
  await appendFile(path, half);
  await store.refresh();
  assert.deepEqual(inputs(), [1], "a line still being written is not counted");
  await appendFile(path, rest);
  await store.refresh();
  assert.deepEqual(inputs(), [1, 5]);

  await writeFile(path, answer({ id: "m9", usage: tokens(7, 0, 0, 0) }) + answer({ id: "m10", usage: tokens(8, 0, 0, 0) }) + answer({ id: "m11", usage: tokens(9, 0, 0, 0) }));
  await store.refresh();
  assert.deepEqual(inputs(), [7, 8, 9], "a rewritten file is read whole");
  await rm(path);
  await store.refresh();
  assert.equal(summaryOf(store.distinct(), table, lastDays(7, NOW)).totals.messages, 3, "a cleaned up transcript keeps its figures");
});

test("a message costs what the published prices say", () => {
  const { input, cacheRead, cacheWrite, output } = costOf(table, message({ input: 3, cacheRead: 10, cacheWrite: 5, cacheWrite1h: 2, output: 4 }));
  assert.deepEqual([input, cacheRead, cacheWrite, output], [3, 1, 3 * 2 + 2 * 4, 40]);
  assert.equal(costOf(table, message({ input: 3, fast: true })).input, 6);
  assert.equal(costOf(table, message({ input: 150000 })).input, 750000, "a long prompt pays the long prompt price");
  assert.equal(costOf(table, message({ input: 150000, calls: 2 })).input, 150000, "two calls of 75,000 are two short prompts");
  assert.equal(costOf(table, message({ model: "claude-test[1m]", input: 1 })).input, 1);
  assert.equal(costOf(table, message({ model: "maker/model", input: 1 })).input, 3);
  assert.equal(costOf(table, message({ model: "sans-prix", input: 1 })), null);
  assert.equal(costOf(table, message({ model: "claude-test-2", input: 1 })), null, "a near name is not a price");
});

test("a model without a price is unknown, not free", () => {
  const entry = (model, output) => ({ message: { ...message({ model, output }), at: NOW, id: model, thinking: 0 }, thread: "t", configDir: "/c", folder: "/w" });
  const { totals, models } = summaryOf([entry("claude-test", 1), entry("mystery", 100)], table, lastDays(7, NOW));
  assert.equal(totals.costUsd, 10);
  assert.equal(totals.unpricedMessages, 1);
  assert.equal(totals.unpricedTokens, 100);
  assert.equal(models.find(({ model }) => model === "mystery").costUsd, null);
});

test("the last known prices outlive a failed fetch, which says so", async () => {
  const file = join(home, "prices.json");
  const good = async () => new Response(JSON.stringify({ "claude-test": { input_cost_per_token: 1, output_cost_per_token: 1 } }));
  const first = new Prices({ file, fetch: good, now: () => NOW });
  assert.equal(await first.refresh(), true);
  const later = new Prices({ file, fetch: async () => { throw new Error("pas de réseau"); }, now: () => NOW + 48 * 3600 * 1000 });
  await later.load();
  assert.equal(later.isDue(), true);
  assert.equal(await later.refresh(), false);
  assert.equal(costOf(later.table, message({ input: 2 })).input, 2);
  assert.match(later.describe().problem, /non rafraîchis \(pas de réseau\)/);
  assert.equal(later.isDue(), false, "not tried again at once");
});

test("days are local, windows include today, and an idle today does not break a streak", () => {
  const entry = (day, hour, id) => ({ message: { ...message({ output: 1 }), at: new Date(2026, 11, day, hour).getTime(), id, thinking: 0 }, thread: "t", configDir: "/c", folder: "/w" });
  const entries = [entry(15, 23, "old"), entry(16, 0, "first"), entry(20, 23, "a"), entry(21, 0, "b")];
  const names = lastDays(7, NOW);
  assert.deepEqual([names[0], names.at(-1)], ["2026-12-16", "2026-12-22"]);
  assert.equal(summaryOf(entries, table, names).totals.messages, 3);
  const { days, activeDays, currentStreak, longestStreak } = calendarOf(entries, table, names);
  assert.equal(days.length, 7);
  assert.deepEqual({ activeDays, currentStreak, longestStreak }, { activeDays: 3, currentStreak: 2, longestStreak: 2 });
});

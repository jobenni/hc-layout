// The thread that reads transcripts, so the engine's own loop never waits for gigabytes of text.
// In: { id, question, params }. Out: { id, answer } | { id, error } | { moved: true }.

import { parentPort, workerData } from "node:worker_threads";
import { Prices } from "./prices.js";
import { UsageStore } from "./store.js";
import { calendarOf, hoursOf, lastDays, narrowed, summaryOf, threadOf, threadsOf } from "./totals.js";

const FRESH_MS = 60 * 1000;
const PATIENCE_MS = 1500;
const WITHOUT_READING = new Set(["save", "keep", "setPrice"]);

const store = new UsageStore({ dirs: workerData.dirs, file: workerData.usageFile });
const prices = new Prices({ file: workerData.pricesFile, ownFile: workerData.ownPricesFile, ...(workerData.isOffline ? { fetch: async () => { throw new Error("hors ligne"); } } : {}) });
const loaded = Promise.all([store.load(), prices.load()]);
let readingFiles = null;
let readingPrices = null;

const announce = (hasMoved) => { if (hasMoved) parentPort.postMessage({ moved: true }); };

function refreshFiles() {
  readingFiles ??= loaded.then(() => store.refresh()).then(announce).finally(() => { readingFiles = null; });
  return readingFiles;
}

function refreshPrices() {
  readingPrices ??= prices.refresh().then(announce).finally(() => { readingPrices = null; });
  return readingPrices;
}

const waitAtMost = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(resolve, ms); })]).finally(() => clearTimeout(timer));
};

/** Reads what changed when the figures are old, but answers within PATIENCE_MS: `reading` then says so. */
async function bringUpToDate({ refresh = false } = {}) {
  await loaded;
  const due = [];
  if (refresh || Date.now() - (store.readAt ?? 0) > FRESH_MS) due.push(refreshFiles());
  if (prices.isDue()) due.push(refreshPrices());
  await waitAtMost(Promise.all(due), PATIENCE_MS);
}

const daysAsked = ({ days, day = null }) => (day === null ? lastDays(days) : [day]);

const answers = {
  save: () => store.save(),
  keep: async () => { await refreshFiles(); await store.save(); },
  setPrice: async ({ model, price }) => { const overrides = await prices.set(model, price); announce(true); return { overrides }; },
  summary: ({ filter, ...asked }) => {
    const names = daysAsked(asked);
    const entries = narrowed(store.distinct(), filter);
    return {
      since: names[0], until: names.at(-1), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      readAt: store.readAt ? new Date(store.readAt).toISOString() : null,
      ...summaryOf(entries, prices.table, names), hours: names.length === 1 ? hoursOf(entries, prices.table, names[0]) : null, prices: prices.describe(),
    };
  },
  calendar: ({ days = 365, filter }) => calendarOf(narrowed(store.distinct(), filter), prices.table, lastDays(days)),
  threads: ({ filter, ...asked }) => threadsOf(narrowed(store.distinct(), filter), prices.table, daysAsked(asked)),
  thread: ({ ids }) => threadOf(store.distinct(), prices.table, ids),
};

parentPort.on("message", async ({ id, question, params }) => {
  try {
    await (WITHOUT_READING.has(question) ? loaded : bringUpToDate(params));
    const answer = await answers[question](params);
    parentPort.postMessage({ id, answer, reading: store.reading });
  } catch (error) {
    parentPort.postMessage({ id, error: error.message });
  }
});

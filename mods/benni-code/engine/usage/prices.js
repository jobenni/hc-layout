// API prices per token, from LiteLLM's public table. A model it does not list has no price: never zero.

import { readJson, writeJson } from "../files.js";

export const PRICES_SOURCE = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const FRESH_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 30000;
const TIER_KEY = /^input_cost_per_token(_above_(\d+)k_tokens)$/;

function ratesOf(entry, suffix = "") {
  const input = entry[`input_cost_per_token${suffix}`];
  const output = entry[`output_cost_per_token${suffix}`];
  if (typeof input !== "number" || typeof output !== "number") return null;
  const cacheWrite = entry[`cache_creation_input_token_cost${suffix}`] ?? input;
  return {
    input, output, cacheWrite,
    cacheRead: entry[`cache_read_input_token_cost${suffix}`] ?? input,
    cacheWrite1h: entry[`cache_creation_input_token_cost_above_1hr${suffix}`] ?? cacheWrite,
  };
}

/** LiteLLM's document, reduced to what a transcript lets us price. */
export function priceTable(document) {
  const table = {};
  for (const [model, entry] of Object.entries(document)) {
    const base = ratesOf(entry);
    if (!base) continue;
    const tiers = Object.keys(entry).flatMap((key) => {
      const [, suffix, thousands] = TIER_KEY.exec(key) ?? [];
      const rates = suffix ? ratesOf(entry, suffix) : null;
      return rates ? [{ above: Number(thousands) * 1000, rates }] : [];
    }).sort((one, other) => other.above - one.above);
    const { fast = null, us = null } = entry.provider_specific_entry ?? {};
    table[model.toLowerCase()] = { base, tiers, fast, us };
  }
  return table;
}

const PER_MILLION = 1e6;
// What Anthropic asks of its cache beside its input price, for a price given without them.
const CACHE_READ_SHARE = 0.1;
const CACHE_WRITE_SHARE = 1.25;

const modelKey = (model) => model.toLowerCase().replace(/\[.*$/, "");

/** The person's price, { input, output, cacheRead, cacheWrite } in USD per million, as an entry of the table. */
function ownPrice({ input, output, cacheRead = input * CACHE_READ_SHARE, cacheWrite = input * CACHE_WRITE_SHARE }) {
  const base = { input, output, cacheRead, cacheWrite, cacheWrite1h: cacheWrite };
  return { base: Object.fromEntries(Object.entries(base).map(([kind, price]) => [kind, price / PER_MILLION])), tiers: [], fast: null, us: null };
}

function checkedPrice(price) {
  const known = ["input", "output", "cacheRead", "cacheWrite"].filter((kind) => price[kind] !== undefined && price[kind] !== null);
  if (!known.includes("input") || !known.includes("output")) throw new Error("Donne le prix d'entrée et le prix de sortie");
  if (known.some((kind) => !Number.isFinite(price[kind]) || price[kind] < 0)) throw new Error("Un prix est un nombre positif, en dollars par million de tokens");
  return Object.fromEntries(known.map((kind) => [kind, price[kind]]));
}

/** Exact name only, or OpenRouter's for a "maker/model" one: a near name could be another generation's price. */
export function priceOf(table, model) {
  const name = modelKey(model);
  return table[name] ?? (name.includes("/") ? table[`openrouter/${name}`] : undefined) ?? null;
}

/** The cost of one message, by kind of token; null when its model has no known price. */
export function costOf(table, message) {
  const price = priceOf(table, message.model);
  if (!price) return null;
  const promptPerCall = (message.input + message.cacheRead + message.cacheWrite) / message.calls;
  const rates = price.tiers.find(({ above }) => promptPerCall > above)?.rates ?? price.base;
  const multiple = (message.fast ? price.fast ?? 1 : 1) * (message.usOnly ? price.us ?? 1 : 1);
  const longWrites = Math.min(message.cacheWrite1h, message.cacheWrite);
  return {
    input: message.input * rates.input * multiple,
    cacheRead: message.cacheRead * rates.cacheRead * multiple,
    cacheWrite: ((message.cacheWrite - longWrites) * rates.cacheWrite + longWrites * rates.cacheWrite1h) * multiple,
    output: message.output * rates.output * multiple,
    cacheSavings: message.cacheRead * (rates.input - rates.cacheRead) * multiple,
  };
}

export class Prices {
  constructor({ file, ownFile = `${file}.own`, fetch = globalThis.fetch, now = Date.now }) {
    Object.assign(this, { file, ownFile, fetch, now, own: {}, table: {}, published: {}, fetchedAt: null, problem: null, triedAt: 0 });
  }

  async load() {
    const saved = await readJson(this.file, null).catch(() => null);
    this.own = await readJson(this.ownFile, {});
    if (saved) this.fetchedAt = saved.fetchedAt;
    this.publish(saved?.table ?? {});
  }

  /** `table` is what costs are counted with: the published prices under the person's own. */
  publish(published) {
    this.published = published;
    this.table = { ...published, ...Object.fromEntries(Object.entries(this.own).map(([model, price]) => [model, ownPrice(price)])) };
  }

  /** price null: the published one counts again. */
  async set(model, price) {
    if (typeof model !== "string" || !model.trim()) throw new Error("Donne le nom du modèle");
    const { [modelKey(model.trim())]: _former, ...others } = this.own;
    this.own = price === null ? others : { ...others, [modelKey(model.trim())]: checkedPrice(price) };
    this.publish(this.published);
    await writeJson(this.ownFile, this.own);
    return this.overrides();
  }

  overrides() {
    return Object.entries(this.own).map(([model, price]) => ({ model, ...price }));
  }

  isDue() {
    return this.now() - (this.fetchedAt ?? 0) > FRESH_MS && this.now() - this.triedAt > RETRY_MS;
  }

  /** True when the table changed. A failure keeps the last known prices and says so. */
  async refresh() {
    this.triedAt = this.now();
    try {
      const response = await this.fetch(PRICES_SOURCE, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`réponse ${response.status}`);
      const table = priceTable(await response.json());
      if (Object.keys(table).length === 0) throw new Error("table vide");
      Object.assign(this, { fetchedAt: this.now(), problem: null });
      this.publish(table);
      await writeJson(this.file, { table, fetchedAt: this.fetchedAt });
      return true;
    } catch (error) {
      this.problem = this.fetchedAt
        ? `Prix non rafraîchis (${error.message}) : ceux du dernier relevé servent encore.`
        : `Prix indisponibles (${error.message}) : les coûts sont inconnus.`;
      return false;
    }
  }

  describe() {
    return { source: PRICES_SOURCE, fetchedAt: this.fetchedAt ? new Date(this.fetchedAt).toISOString() : null, problem: this.problem, overrides: this.overrides() };
  }
}

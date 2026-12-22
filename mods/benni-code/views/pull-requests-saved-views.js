// Named sets of filters, kept in localStorage under one key by page. No host call here: `store` is localStorage.

/** `defaults` gives the fields a view has: one saved by an older version is completed with them. */
export class SavedViews {
  constructor(store, key, defaults) {
    Object.assign(this, { store, key, defaults });
    const kept = JSON.parse(store.getItem(key) ?? "null") ?? {};
    this.current = this.complete(kept.current ?? {});
    this.list = (kept.list ?? []).map(({ name, view }) => ({ name, view: this.complete(view) }));
  }

  complete(view) {
    return Object.fromEntries(Object.entries(this.defaults).map(([field, value]) => [field, view[field] ?? value]));
  }

  keep() {
    this.store.setItem(this.key, JSON.stringify({ current: this.current, list: this.list }));
  }

  change(part) {
    this.current = { ...this.current, ...part };
    this.keep();
  }

  /** Back to the page's own filters; the sort stays, as it hides nothing. */
  reset() {
    this.change({ ...this.defaults, sort: this.current.sort });
  }

  save(name) {
    const wanted = name.trim();
    if (!wanted) return;
    const saved = { name: wanted, view: this.current };
    const at = this.list.findIndex((one) => one.name === wanted);
    this.list = at === -1 ? [...this.list, saved] : this.list.with(at, saved);
    this.keep();
  }

  rename(name, next) {
    const wanted = next.trim();
    if (!wanted || this.list.some((one) => one.name === wanted)) return;
    this.list = this.list.map((one) => (one.name === name ? { ...one, name: wanted } : one));
    this.keep();
  }

  remove(name) {
    this.list = this.list.filter((one) => one.name !== name);
    this.keep();
  }

  open(name) {
    const saved = this.list.find((one) => one.name === name);
    if (saved) this.change(saved.view);
  }

  /** The saved view the filters shown are exactly, or null. */
  get shown() {
    const shown = JSON.stringify(this.current);
    return this.list.find(({ view }) => JSON.stringify(view) === shown)?.name ?? null;
  }
}

/** How many fields of `view` differ from the page's own, the sort and the text apart. */
export function filterCount(view, defaults) {
  return Object.keys(defaults).filter((field) => !["sort", "text"].includes(field))
    .reduce((total, field) => total + (Array.isArray(view[field]) ? view[field].length : Number(view[field] !== defaults[field])), 0);
}

// Brief memory of what the hosts answered. Two views asking the same thing share one request.

export class Reads {
  constructor(now = Date.now) {
    this.now = now;
    this.entries = new Map();
  }

  read(key, lifetimeMs, load, { refresh = false } = {}) {
    const known = this.entries.get(key);
    if (known && (known.isPending || (!refresh && known.expiresAt > this.now()))) return known.value;
    for (const [other, { isPending, expiresAt }] of this.entries) if (!isPending && expiresAt <= this.now()) this.entries.delete(other);
    const entry = { isPending: true, expiresAt: 0, value: load() };
    this.entries.set(key, entry);
    entry.value.then(
      () => Object.assign(entry, { isPending: false, expiresAt: this.now() + lifetimeMs }),
      () => { if (this.entries.get(key) === entry) this.entries.delete(key); },
    );
    return entry.value;
  }

  forget(matches = () => true) {
    for (const key of this.entries.keys()) if (matches(key)) this.entries.delete(key);
  }
}

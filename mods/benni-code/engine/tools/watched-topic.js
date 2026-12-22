// A /sync topic read again on a beat, only while a view holds it, and moved only when its value changed. A first
// reading that fails is a value too: the view gets the error, and what the next beat reads replaces it.

export function watchedTopic(engine, name, { everyMs, read }) {
  const values = new Map();
  const reading = new Set();
  const refresh = async (key) => {
    const value = await read(key);
    const text = JSON.stringify(value);
    const changed = values.get(key)?.text !== text;
    values.set(key, { value, text });
    return changed;
  };
  const open = async (key) => {
    if (!values.has(key)) await refresh(key).catch((error) => { values.set(key, { error, text: null }); });
  };
  const valueOf = (key) => {
    const { value = null, error } = values.get(key) ?? {};
    if (error) throw error;
    return value;
  };
  engine.registerTopic(name, { open, read: valueOf });
  const beat = setInterval(() => {
    for (const key of values.keys()) {
      const topic = name + key;
      if (!engine.topics.isWatched(topic)) values.delete(key);
      else if (!reading.has(key)) {
        reading.add(key);
        refresh(key).then((changed) => { if (changed) engine.topics.moved(topic); })
          .catch((error) => engine.problem(error, topic)).finally(() => reading.delete(key));
      }
    }
  }, everyMs);
  beat.unref();
  engine.onStop(() => clearInterval(beat));
}

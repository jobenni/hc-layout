// The engine's rounds: work done over and over, once sure that no other engine does the same.

// server.js makes one of two engines started together leave within 10 s: none acts before.
const RIVAL_ENGINE_GONE_MS = Number(process.env.BENNI_ENGINE_RIVAL_MS ?? 15000);

/** Waits for `work`, but not for ever: one thread whose Claude is slow must not hold back the others' round. */
export function atMost(ms, work) {
  let timer;
  const patience = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([work, patience]).finally(() => clearTimeout(timer));
}

/** Starts `work` every `everyMs` once the threads are known; a round never overlaps the one before. */
export function onBeat(engine, where, everyMs, work) {
  let isWorking = false;
  let beat = null;
  const round = async () => {
    if (isWorking) return;
    isWorking = true;
    await work().catch((error) => engine.problem(error, where));
    isWorking = false;
  };
  const begin = () => { beat = setInterval(round, everyMs).unref(); round(); };
  const start = setTimeout(() => engine.threads.ready.then(begin, () => {}), RIVAL_ENGINE_GONE_MS).unref();
  engine.onStop(() => { clearTimeout(start); clearInterval(beat); });
}

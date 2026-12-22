// Herdr copies the whole of what layout(), theme() or shared() give at each call, which froze the window when a screen
// asked many times. None of them changes while a function runs, so one copy serves the whole turn: an event, a draw.

/** Longer than any turn: what was read is never older than this, even if the end of the turn were missed. */
const TURN_MS = 100;

/** `read` asked once per turn. `forget()` asks again at once, for after a change of ours. */
export function oncePerTurn(read) {
  let kept = null;
  const get = () => {
    if (kept === null || Date.now() - kept.at > TURN_MS) {
      const mine = kept = { value: read(), at: Date.now() };
      Promise.resolve().then(() => { if (kept === mine) kept = null; });
    }
    return kept.value;
  };
  get.forget = () => { kept = null; };
  return get;
}

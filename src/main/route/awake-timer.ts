// A time limit that counts only the time this process could answer. A busy or slow computer can stall main for seconds;
// what a program or a session did meanwhile is read when main is back, so those seconds are not the other side's. Pure.

/** How finely the time is counted; a gap longer than this counts as one tick. */
const TICK_MS = 250

/** Calls `onExpire` once `ms` of answering time have passed. Returns the call that cancels it. */
export function awakeTimer (ms: number, onExpire: () => void): () => void {
  const tick = Math.min(TICK_MS, ms)
  let left = ms
  let last = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    // A clock set back must not add time to what is left.
    left -= Math.max(0, Math.min(now - last, tick))
    last = now
    if (left > 0) return
    clearInterval(timer)
    onExpire()
  }, tick)
  return () => { clearInterval(timer) }
}

// When a page's handler of `onForget` has really handled what it was told: the handler may return a promise (the delete of what the page kept is a transaction that commits later), and the browser stops
// owing the stamps only once it settles. No Electron.

/** The longest the browser waits for the promise a handler returned: a delete that has not committed by then is not acknowledged, so the stamps stay owed and are told again at the host's next start. */
export const FORGET_SETTLE_MS = 60_000

/**
 * Runs `handle`, the page's handler, and calls `acknowledge` once what it returned says the stamps are handled: at once for a value that is no promise (a handler that returns nothing, or throws, as before),
 * and when a promise fulfils within `FORGET_SETTLE_MS`. A promise that rejects, or that has not settled in time, is never acknowledged. Never throws.
 * With `bounded` false the promise is waited for as long as it takes: only for a handler that answers for a bound of its own (a component's erasures are each ended by the component host), since the 60 s here run from
 * the arrival of each message, and the messages of a Clear all arrive together while their handler works through them one after the other.
 */
export function acknowledgeWhenSettled (handle: () => unknown, acknowledge: () => void, bounded: boolean = true): void {
  let result: unknown
  try { result = handle() } catch { /* the page's own */ }
  let isPromise = false
  try {
    isPromise = typeof (result as { readonly then?: unknown } | null | undefined)?.then === 'function'
  } catch {
    // A value whose `then` throws is nothing the page can have meant as a promise: it is not acknowledged.
    return
  }
  if (!isPromise) { acknowledge(); return }
  let waiting = true
  const timer = bounded ? setTimeout(() => { waiting = false }, FORGET_SETTLE_MS) : undefined
  const settled = (heard: boolean): void => {
    clearTimeout(timer)
    const wasWaiting = waiting
    waiting = false
    if (heard && wasWaiting) acknowledge()
  }
  try {
    Promise.resolve(result).then(() => { settled(true) }, () => { settled(false) })
  } catch {
    settled(false)
  }
}

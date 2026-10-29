// Keeps an integration's host counted as in use while something shows its page, so the idle timer that puts an on-demand host to sleep
// never fires under a panel a person is looking at. No Electron.

/** Calls `touch` every `everyMs` milliseconds until the returned stop is called. */
export function keepUsed (touch: () => void, everyMs: number): () => void {
  const timer = setInterval(touch, everyMs)
  timer.unref()
  return () => { clearInterval(timer) }
}

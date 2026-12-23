// Tells a waiting load that the computer is online again, or has woken with a network. Main gets no event for a change
// of network, so while something waits, and only then, the flag Chromium already keeps is read once a second.

export const ONLINE_LOOK_MS = 1_000

export interface OnlineDeps {
  readonly online: () => boolean
  /** The computer woke from sleep. */
  readonly onResume: (listener: () => void) => void
}

/** Returns the subscription: `listener` is called each time the computer comes back, until the returned call removes it. */
export function onlineAgain (deps: OnlineDeps): (listener: () => void) => () => void {
  const listeners = new Set<() => void>()
  let looking: ReturnType<typeof setInterval> | undefined
  let was = true
  const tell = (): void => { for (const listener of [...listeners]) listener() }
  deps.onResume(() => {
    was = deps.online()
    if (was) tell()
  })
  return (listener) => {
    if (looking === undefined) {
      was = deps.online()
      looking = setInterval(() => {
        const now = deps.online()
        const back = now && !was
        was = now
        if (back) tell()
      }, ONLINE_LOOK_MS)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0 && looking !== undefined) {
        clearInterval(looking)
        looking = undefined
      }
    }
  }
}

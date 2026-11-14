import type { SeriesGrantPorts } from '../series-grant.js'

/**
 * What the broker and the shell say of a site's grant of the series group, as the tests move it: the person gives it or removes it, the site's last page closes (which, in the
 * shell's order, is counted first and then takes the this-time grant and tells), and a change can go untold.
 */
export function seriesGrantFake (initial: 'remembered' | 'this-time' | undefined, root: string) {
  const state = { duration: initial, open: true, quiet: false }
  const listeners = new Set<(root: string) => void>()
  const tell = (of: string = root): void => { if (!state.quiet) for (const listener of [...listeners]) listener(of) }
  const ports: SeriesGrantPorts = {
    durationOf: () => state.duration,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    open: () => state.open
  }
  return {
    ports,
    give: (duration: 'remembered' | 'this-time'): void => { state.duration = duration; tell() },
    remove: (): void => { state.duration = undefined; tell() },
    closeLastPage: (): void => {
      state.open = false
      if (state.duration !== 'this-time') return
      state.duration = undefined
      tell()
    },
    openPage: (): void => { state.open = true },
    changed: (of: string): void => { tell(of) },
    silently: (change: () => void): void => {
      state.quiet = true
      try { change() } finally { state.quiet = false }
    },
    listening: (): number => listeners.size
  }
}

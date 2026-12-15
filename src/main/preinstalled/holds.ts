// Which sites a pre-install pass has in hand. A pass takes every site it lists from its first line to its last, so the person's Try again on one of them never runs beside it: the
// press would spend a try the pass also counts, or end a start the pass counts as cut short. A count for each origin, since passes of one run follow each other and may overlap
// at their ends. A reader that needs a site's try to have ended (`free`) is told when the last pass holding it lets it go. No Electron.

export interface Holds {
  /** Takes `origins` for a pass; the function it returns lets them go, once. */
  readonly enter: (origins: readonly string[]) => () => void
  /** Whether a pass holds `origin` now. */
  readonly holds: (origin: string) => boolean
  /** How many times a pass has taken `origin` since the start: two reads that differ are about two different tries. */
  readonly taken: (origin: string) => number
  /** Resolves once no pass holds any of `origins`: at once when none does. Never rejects. */
  readonly free: (origins: readonly string[]) => Promise<void>
}

export function createHolds (): Holds {
  const held = new Map<string, number>()
  const times = new Map<string, number>()
  const waiting = new Set<() => void>()
  return {
    enter: (origins) => {
      for (const origin of origins) {
        held.set(origin, (held.get(origin) ?? 0) + 1)
        times.set(origin, (times.get(origin) ?? 0) + 1)
      }
      let left = false
      return () => {
        if (left) return
        left = true
        for (const origin of origins) {
          const count = (held.get(origin) ?? 1) - 1
          if (count <= 0) held.delete(origin)
          else held.set(origin, count)
        }
        for (const check of [...waiting]) check()
      }
    },
    holds: (origin) => held.has(origin),
    taken: (origin) => times.get(origin) ?? 0,
    free: async (origins) => {
      if (!origins.some((origin) => held.has(origin))) return
      await new Promise<void>((resolve) => {
        const check = (): void => {
          if (origins.some((origin) => held.has(origin))) return
          waiting.delete(check)
          resolve()
        }
        waiting.add(check)
      })
    }
  }
}

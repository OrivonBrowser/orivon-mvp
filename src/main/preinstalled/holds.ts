// Which sites a pre-install pass has in hand. A pass takes every site it lists from its first line to its last, so the person's Try again on one of them never runs beside it: the
// press would spend a try the pass also counts, or end a start the pass counts as cut short. A count for each origin, since passes of one run follow each other and may overlap
// at their ends. No Electron.

export interface Holds {
  /** Takes `origins` for a pass; the function it returns lets them go, once. */
  readonly enter: (origins: readonly string[]) => () => void
  /** Whether a pass holds `origin` now. */
  readonly holds: (origin: string) => boolean
}

export function createHolds (): Holds {
  const held = new Map<string, number>()
  return {
    enter: (origins) => {
      for (const origin of origins) held.set(origin, (held.get(origin) ?? 0) + 1)
      let left = false
      return () => {
        if (left) return
        left = true
        for (const origin of origins) {
          const count = (held.get(origin) ?? 1) - 1
          if (count <= 0) held.delete(origin)
          else held.set(origin, count)
        }
      }
    },
    holds: (origin) => held.has(origin)
  }
}

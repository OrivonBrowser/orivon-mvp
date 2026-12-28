// How the calls of a "confirm each call" group ended, counted for the report (`../../diagnostics/confirm-each-call-hook.ts`): by the standard's code and group and by one of four fixed words.
// A site, an address, a folder or an answer's sheet is never kept. The code and the group are kept as a pair, and only for a standard the build defines: those of an installed standard, whatever
// their text, and every pair past `MOST_PAIRS`, are counted under `other`.
import { CONFIRM_ENDINGS, MOST_PAIRS, OTHER, reportedPair } from '../../diagnostics/confirm-each-call-hook.js'
import type { ConfirmCallCounts, ConfirmEnding } from '../../diagnostics/confirm-each-call-hook.js'

export type { ConfirmEnding }

export interface ConfirmCounts {
  /** Notes how a call to `code`'s `group` ended; it never throws. */
  readonly note: (code: string, group: string, ending: ConfirmEnding) => void
  readonly read: () => readonly ConfirmCallCounts[]
}

const OTHER_KEY = `${OTHER} ${OTHER}`

const plus = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER)

export function createConfirmCounts (): ConfirmCounts {
  const pairs = new Map<string, { code: string, group: string, counts: Record<ConfirmEnding, number> }>()
  return {
    note: (code, group, ending) => {
      if (!CONFIRM_ENDINGS.includes(ending)) return
      let stated = reportedPair(code, group)
      let key = `${stated.code} ${stated.group}`
      // The row of `other` is not one of the pairs the bound counts, so what an installed standard brings never takes a slot of an official pair.
      if (!pairs.has(key) && pairs.size - (pairs.has(OTHER_KEY) ? 1 : 0) >= MOST_PAIRS) {
        stated = { code: OTHER, group: OTHER }
        key = OTHER_KEY
      }
      const held = pairs.get(key) ?? { ...stated, counts: { allowed: 0, remembered: 0, 'by-mode': 0, declined: 0 } }
      held.counts[ending] = plus(held.counts[ending], 1)
      pairs.set(key, held)
    },
    read: () => [...pairs.values()].map(({ code, group, counts }) => ({ code, group, ...counts }))
  }
}

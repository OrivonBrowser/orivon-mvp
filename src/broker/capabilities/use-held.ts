// What the calls under way of a metered group may still use, by holder and group and, for a site's call through an integration, by the site. In
// memory only, since a call that ends with the browser is not counted either.

import type { BudgetTicket } from '../use-contracts.js'

export interface HeldUse {
  /** What is held under `key` now. */
  under (key: string): number
  /** The ticket of one call, held under each of `keys`; `add` counts what it used, once. */
  ticket (keys: readonly string[], add: (amount: number) => void): BudgetTicket
}

export function createHeldUse (): HeldUse {
  const held = new Map<string, number>()
  const under = (key: string): number => held.get(key) ?? 0
  return {
    under,
    ticket (keys, add) {
      let holding = 0
      let told = false
      const hold = (amount: number): void => {
        for (const key of keys) {
          const left = under(key) + amount - holding
          if (left > 0) held.set(key, left)
          else held.delete(key)
        }
        holding = amount
      }
      return {
        hold (amount) { if (!told) hold(amount) },
        release () { hold(0) },
        count (amount) {
          if (told) return
          hold(0)
          told = true
          add(amount)
        }
      }
    }
  }
}

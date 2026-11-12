// The daily budgets of the metered groups a site holds, as the Uses page of the site-info popup shows and changes them. The rows and the check
// of a request are the ones the Web3sites section of Settings uses (`../standards/budget-rows.ts`); only the holder differs: the popup's own
// site, which no request names.

import type { SubsystemContext } from '../registry.js'
import { budgetChangeOf, budgetSettings } from '../standards/budget-rows.js'
import type { BudgetOf, CodeUseRow } from './site-uses.js'

/** What a page's request to change a budget names. */
export interface BudgetRequest {
  readonly code?: unknown
  readonly group?: unknown
  readonly dailyBudget?: unknown
}

export interface SiteUseBudgets {
  /** The budget each grant of `origin` carries on its row: the one of the metered group, under the module's code, whichever code the site asked for it by. */
  readonly of: (origin: string) => BudgetOf
  /**
   * Changes the budget of `origin`'s metered group when `request` is one the Uses page could have sent: a code, a group and a whole number inside the
   * bounds, for a group that `rows` (what the popup lists) shows with a box. A website's budget is never no limit, as a Web3site's is not.
   */
  readonly set: (origin: string, request: BudgetRequest, rows: readonly CodeUseRow[]) => 'ok' | 'refused'
}

export function siteUseBudgets (ctx: Pick<SubsystemContext, 'broker' | 'standards'>): SiteUseBudgets {
  const settings = budgetSettings(() => ctx.broker, (code) => ctx.standards?.view.describe(code)?.title)
  return {
    of (origin) {
      const held = settings.rowsFor(origin)
      if (held.length === 0) return () => undefined
      return (code, group) => {
        const counted = ctx.standards?.view.lookup(code)?.code
        return counted === undefined ? undefined : held.find((row) => row.code === counted && row.group === group)
      }
    },
    set (origin, request, rows) {
      const change = budgetChangeOf(request)
      if (change === null) return 'refused'
      // A group given only this time keeps nothing, so it has no box: a request for one is refused whatever a page sends.
      if (!rows.some((row) => row.duration === 'remembered' && row.group === change.group && row.budget?.code === change.code)) return 'refused'
      try {
        return settings.set(origin, change) ? 'ok' : 'refused'
      } catch (error) {
        console.error('[site-info] a daily budget could not be changed:', error)
        return 'refused'
      }
    }
  }
}

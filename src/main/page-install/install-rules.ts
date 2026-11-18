// The two limits a page cannot argue with: one sheet at a time in a tab, and an origin the person has turned away three times in a session is
// answered 'refused' with nothing shown until the browser restarts. Held in main, keyed by the tab and, for the count, by the registrable domain of the
// origin the transport derived: the subdomains of one site are one asker, so a page cannot start again under a new one.
import { registrableDomainOf } from '../privacy/site-of.js'

/** How many times one site may be dismissed (Cancel, Escape, closing the sheet) before it is refused silently. */
export const MAX_DISMISSALS = 3

/** The most sites whose dismissals are counted: the oldest is forgotten past it, which is the only way a count is ever lost. */
const MAX_COUNTED = 1024

export type TurnedAway = 'busy' | 'silenced'

export interface OpenAsk {
  readonly ok: true
  /** Ends the ask: the tab may have another, and `dismissed` counts against the origin. Safe to call twice; only the first counts. */
  readonly end: (dismissed: boolean) => void
}

export interface InstallRules {
  /** Starts the one ask `tab` may have for `origin`, or says why it may not. */
  readonly begin: (tab: object, origin: string) => OpenAsk | { readonly ok: false, readonly reason: TurnedAway }
}

/** What the count of an origin is kept under: its registrable domain, or the origin itself when it has none (a loopback page counts by its port). */
const countedAs = (origin: string): string => registrableDomainOf(origin) ?? origin

export function createInstallRules (): InstallRules {
  const open = new WeakSet<object>()
  const dismissals = new Map<string, number>()
  return {
    begin: (tab, origin) => {
      const site = countedAs(origin)
      if ((dismissals.get(site) ?? 0) >= MAX_DISMISSALS) return { ok: false, reason: 'silenced' }
      if (open.has(tab)) return { ok: false, reason: 'busy' }
      open.add(tab)
      let ended = false
      return {
        ok: true,
        end: (dismissed) => {
          if (ended) return
          ended = true
          open.delete(tab)
          if (!dismissed) return
          const count = (dismissals.get(site) ?? 0) + 1
          dismissals.delete(site)
          dismissals.set(site, count)
          if (dismissals.size > MAX_COUNTED) dismissals.delete(dismissals.keys().next().value as string)
        }
      }
    }
  }
}

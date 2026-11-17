// The two limits a page cannot argue with: one sheet at a time in a tab, and an origin the person has turned away three times in a session is
// answered 'refused' with nothing shown until the browser restarts. Held in main, keyed by the tab and by the origin the transport derived.

/** How many times one origin may be dismissed (Cancel, Escape, closing the sheet) before it is refused silently. */
export const MAX_DISMISSALS = 3

/** The most origins whose dismissals are counted: the oldest is forgotten past it, which is the only way a count is ever lost. */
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

export function createInstallRules (): InstallRules {
  const open = new WeakSet<object>()
  const dismissals = new Map<string, number>()
  return {
    begin: (tab, origin) => {
      if ((dismissals.get(origin) ?? 0) >= MAX_DISMISSALS) return { ok: false, reason: 'silenced' }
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
          const count = (dismissals.get(origin) ?? 0) + 1
          dismissals.delete(origin)
          dismissals.set(origin, count)
          if (dismissals.size > MAX_COUNTED) dismissals.delete(dismissals.keys().next().value as string)
        }
      }
    }
  }
}

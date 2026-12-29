// The standing half of the update check (ADR-0056): a name can move while a page stays open, and no visit raises a hint for it,
// so every interval each origin the caller lists is looked at again: an origin with an app tab open, and, for the integrations a
// site offered, each origin one was added from. Electron-free: which origins are listed and what one check does come in as functions.

/** How often an origin with an open app tab is looked at: one proof of its name, and the manifest only when the name moved. */
export const OPEN_TAB_CHECK_MS = 5 * 60_000
/** How often a site an integration came from is looked at: no tab of it need be open, so nobody is waiting on the answer. */
export const INTEGRATION_CHECK_MS = 30 * 60_000

export interface UpdateWatchDeps {
  /** The origins to look at now, in any window; may repeat one. */
  readonly openOrigins: () => readonly string[]
  /** One queued check of one origin; a rejection is logged and the watch goes on. */
  readonly check: (origin: string) => Promise<void>
  readonly intervalMs: number
  /** An origin for which no check is made now, as one the person routed through a tunnel: nothing is asked of the network for it. */
  readonly paused?: (origin: string) => boolean
  /** Also looks once this long after the start, for what changed while the browser was closed; none when absent. */
  readonly initialDelayMs?: number | undefined
  /** Names what the watch looks at in the log line a failed check leaves. */
  readonly what?: string
  /** Says the line of a failed check, which names the origin: given by the part that knows the session, so a private session's line quotes no site. Absent, the line goes to the console as it is. */
  readonly failed?: (message: string, error: unknown) => void
}

/** Starts the watch; the returned function stops it. */
export function startUpdateWatch (deps: UpdateWatchDeps): () => void {
  const running = new Set<string>()
  const sweep = (): void => {
    for (const origin of new Set(deps.openOrigins())) {
      if (running.has(origin) || deps.paused?.(origin) === true) continue
      running.add(origin)
      deps.check(origin)
        .catch((error: unknown) => {
          const line = `[orivon] update check failed for ${deps.what ?? 'an open tab'}`
          if (deps.failed === undefined) console.error(line, origin, error)
          else deps.failed(`${line} ${origin}`, error)
        })
        .finally(() => { running.delete(origin) })
    }
  }
  const timer = setInterval(sweep, deps.intervalMs)
  const first = deps.initialDelayMs === undefined ? undefined : setTimeout(sweep, deps.initialDelayMs)
  return () => {
    clearInterval(timer)
    if (first !== undefined) clearTimeout(first)
  }
}

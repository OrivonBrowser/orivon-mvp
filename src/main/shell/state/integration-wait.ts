import { normalizeHost } from '../../../broker/policy/canonical-host.js'
import { isolationKeyFromUrl } from '../../../broker/policy/origin.js'
import type { TrackedCall } from '../../standards/call-tracker.js'
import type { ShellStatePart } from '../shell-state-parts.js'

/** How long a call waits before the chip says so: a call that answers sooner is never shown. */
export const SHOW_AFTER_MS = 500

/** The words the verifier host gives a wait that serves the load of a name (`onBehalfOf` of a `code-wait`). */
const LOAD_OF = 'load of '

/** The two addresses a tab can be waiting on: the page it holds, and the one a navigation has started toward. */
export interface WaitTarget {
  readonly committed: string | undefined
  readonly pending: string | undefined
}

/** The host a load of a name is reported under, for a web address; undefined for any other. */
function loadedName (url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  try {
    const parsed = new URL(url)
    const host = normalizeHost(parsed.hostname)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && host !== '' ? `${LOAD_OF}${host}` : undefined
  } catch {
    return undefined
  }
}

/**
 * The calls that serve a page: made by its site or on the site's behalf, or the load of the name its held or
 * pending address carries. An integration the site offers is not the site, so its calls are not the page's.
 */
export function callsServing (calls: readonly TrackedCall[], { committed, pending }: WaitTarget): TrackedCall[] {
  const site = committed === undefined ? null : isolationKeyFromUrl(committed)
  const loads = new Set([loadedName(committed), loadedName(pending)])
  return calls.filter((call) =>
    (site !== null && (call.caller === site || call.onBehalfOf === site)) ||
    (call.onBehalfOf !== undefined && loads.has(call.onBehalfOf)))
}

export interface IntegrationWaitOptions {
  readonly now?: () => number
  readonly showAfterMs?: number
}

/**
 * What the toolbar's status chip says for the page in front: the oldest call that serves it and has waited long enough to
 * show, as "Asking <the module's wait words>...". The part pushes when the set of calls old enough to show changes, at the
 * moment one grows old enough and when one settles, so a burst of quick calls pushes nothing.
 */
export function createIntegrationWaitPart ({ now = () => Date.now(), showAfterMs = SHOW_AFTER_MS }: IntegrationWaitOptions = {}): ShellStatePart {
  return {
    name: 'integrationWait',
    read: ({ window, services }, tabs) => {
      const wc = tabs.activeTabId === null ? undefined : window.tabs.liveWebContents(tabs.activeTabId)
      if (wc === undefined || tabs.activeTabId === null) return { integrationWait: null }
      const target = { committed: wc.getURL(), pending: window.tabs.record(tabs.activeTabId)?.inflightUrl }
      const at = now()
      const oldest = callsServing(services.callWaits.list(), target)
        .filter((call) => at - call.startedAt >= showAfterMs)
        .reduce<TrackedCall | undefined>((first, call) => first === undefined || call.startedAt < first.startedAt ? call : first, undefined)
      return { integrationWait: oldest === undefined ? null : { text: `Asking ${oldest.waitWords}...` } }
    },
    watch: ({ services }, push) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      let old = ''
      const sync = (): void => {
        clearTimeout(timer)
        timer = undefined
        const calls = services.callWaits.list()
        const at = now()
        const ready = calls.filter((call) => at - call.startedAt >= showAfterMs).map((call) => call.id).join(',')
        if (ready !== old) {
          old = ready
          push()
        }
        const next = Math.min(...calls.map((call) => call.startedAt + showAfterMs - at).filter((left) => left > 0))
        if (Number.isFinite(next)) {
          timer = setTimeout(sync, next)
          timer.unref()
        }
      }
      const stop = services.callWaits.onChange(sync)
      sync()
      return () => {
        stop()
        clearTimeout(timer)
        timer = undefined
      }
    }
  }
}

export const integrationWaitStatePart: ShellStatePart = createIntegrationWaitPart()

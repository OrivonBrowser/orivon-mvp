// How far this computer's clock is off, as the browser hands it to a node's or a reader's page: two texts among the values the page's host is lent (`OFFER_VALUES`), in ms behind the true time, negative when ahead.
// `lead` judges when a signed record ends. `nodeLead` is for a node's own wall clock, which its TLS also judges certificate dates by, so the browser lends it only a lead that enough independent servers agree on.
// The page keeps the last values it read: a read that fails changes nothing. Plain, so it runs in a page and under plain vitest.
import { OFFER_VALUES } from '../../integrations/host-offer-wire.js'

export const CLOCK_LEAD_VALUE = 'clockLeadMs'
export const NODE_CLOCK_LEAD_VALUE = 'nodeClockLeadMs'
/** The furthest a clock is moved. Public certificates last under 400 days, so a clock further out reaches no server to ask. */
export const MAX_CLOCK_LEAD_MS = 400 * 24 * 60 * 60_000
/** How often a page that runs on reads the values again. */
export const CLOCK_WATCH_MS = 10_000

export interface PageClock {
  readonly refresh: () => Promise<void>
  /** This computer's time with the lead added: what a record's end is judged by. */
  readonly now: () => number
  /** The lead a node's wall clock carries, in ms. */
  readonly nodeLead: () => number
  readonly nodeNow: () => number
  /** Reads the values again every `everyMs`. Returns how to stop. */
  readonly watch: (everyMs?: number) => () => void
}

function leadOf (text: unknown): number {
  const ms = typeof text === 'string' && /^-?\d{1,12}$/.test(text) ? Number(text) : 0
  return Math.max(-MAX_CLOCK_LEAD_MS, Math.min(ms, MAX_CLOCK_LEAD_MS))
}

export function createPageClock (ask: (path: string) => Promise<Pick<Response, 'status' | 'json'>>, local: () => number = Date.now): PageClock {
  let lead = 0
  let nodeLead = 0
  const refresh = async (): Promise<void> => {
    try {
      const answer = await ask(OFFER_VALUES)
      if (answer.status !== 200) return
      const { values } = (await answer.json() ?? {}) as { values?: unknown }
      if (typeof values !== 'object' || values === null) return
      lead = leadOf((values as Record<string, unknown>)[CLOCK_LEAD_VALUE])
      nodeLead = leadOf((values as Record<string, unknown>)[NODE_CLOCK_LEAD_VALUE])
    } catch {
      // Unread: the last values stand.
    }
  }
  return {
    refresh,
    now: () => local() + lead,
    nodeLead: () => nodeLead,
    nodeNow: () => local() + nodeLead,
    watch: (everyMs = CLOCK_WATCH_MS) => {
      const timer = setInterval(() => { refresh().catch((error: unknown) => { console.error('[local-node] the clock leads were not read:', error) }) }, everyMs)
      return () => { clearInterval(timer) }
    }
  }
}

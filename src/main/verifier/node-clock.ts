// How far this computer's clock is off, as the packages that measure it tell the browser: behind the true time in ms, negative when ahead. The core measures nothing and keeps the last word of each source.
// Pages that judge records or run a node are lent it among their values (`protocols/local-node/clock-lead.ts`). A node's wall clock takes only a `broad` lead, one that enough independent servers agree on,
// because a node's own TLS judges certificate dates by that clock. No `electron` import.

import { CLOCK_LEAD_VALUE, NODE_CLOCK_LEAD_VALUE } from '../../protocols/local-node/clock-lead.js'

export interface ClockLead {
  readonly ms: number
  readonly broad: boolean
}

/** In the order last told. */
const told = new Map<string, ClockLead>()

/** `source` says how far the clock is off now; undefined takes back what it said. A source that cannot tell yet says nothing, and what it said before stands. */
export function tellClockLead (source: string, lead: ClockLead | undefined): void {
  told.delete(source)
  if (lead !== undefined && Number.isFinite(lead.ms)) told.set(source, { ms: Math.round(lead.ms), broad: lead.broad })
}

const latest = (matches: (lead: ClockLead) => boolean): number | undefined => [...told.values()].filter((lead) => lead.ms !== 0 && matches(lead)).at(-1)?.ms

/** The lead records are judged by: a broad one before any other. */
export function clockLead (): number {
  return latest((lead) => lead.broad) ?? latest(() => true) ?? 0
}

/** The lead a node's wall clock carries: a broad one, or none. */
export function nodeClockLead (): number {
  return latest((lead) => lead.broad) ?? 0
}

/** The values a page's host is lent. */
export function clockLeadValues (): Record<string, string> {
  return { [CLOCK_LEAD_VALUE]: String(clockLead()), [NODE_CLOCK_LEAD_VALUE]: String(nodeClockLead()) }
}

// What a mounted record says about itself: the types its rows could load, what its bytes were served from, and whether a page load must mount it again.

import { rootId } from '../../resolution/records.js'
import type { NameRecord, RecordType } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import { NO_PROGRESS } from '../../resolution/progress.js'
import type { LoadProgress } from '../../resolution/progress.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { ProtocolRegistry, ResolvedName, WalkedSite } from '../../registry.js'
import type { LoadChoice } from '../protocol.js'
import { crossCheckOf } from './cross-check.js'
import type { SiteRecord } from './sites.js'
import { recordTypeOf } from '../../resolution/walk.js'

/** The distinct types of `records` that a row could load. */
export function loadableTypes (records: readonly NameRecord[]): RecordType[] {
  const types = new Set<RecordType>()
  for (const record of records) {
    const type = recordTypeOf(record)
    if (type !== undefined && type !== 'ddoc' && type !== 'link') types.add(type)
  }
  return [...types]
}

/** What a page's bytes were served from: the root, the row and what stands behind them, and the web server a root-less mount read. */
export function servedAs ({ site }: { readonly site: MountedSite }): string {
  const server = site.pointers.find((step) => step.step === 'contenthash' && step.pointer.kind === 'url')
  return JSON.stringify([site.root === undefined ? null : rootId(site.root), site.servedFrom?.source, site.servedFrom?.checks, server?.step === 'contenthash' && server.pointer.kind === 'url' ? server.pointer.url : null])
}

/**
 * Whether a mounted site must be mounted again for a page load the person starts: one a yes loaded (`ServedFrom.reason`: no other
 * mount gives one, and the next load asks again), and one served while the person has just said yes to another row for this site.
 */
export const mustRemount = (site: MountedSite, consented: string | undefined): boolean =>
  site.servedFrom?.reason !== undefined || (consented !== undefined && consented !== site.servedFrom?.source)

/** What the record of a mount is made with besides the name's records and the walk's site. */
export interface MountedUnder {
  readonly order: readonly LoadRow[]
  readonly choice: LoadChoice
  readonly partition: string | undefined
  readonly progress: LoadProgress
  readonly timeoutMs: number | (() => number)
  readonly now: () => number
}

/** The record of a mount. A mount with no partition is served once and never kept, so nothing would ever read what its comparisons found: it is cross-checked against none. */
export function recordOf (registry: ProtocolRegistry, resolved: ResolvedName, { site, candidates, askAfter }: WalkedSite, under: MountedUnder): SiteRecord {
  const { order, choice, partition, progress, timeoutMs, now } = under
  const crossCheck = choice.crossCheck && partition !== undefined ? crossCheckOf(registry, resolved.name, resolved.records, site, candidates, order, choice, () => typeof timeoutMs === 'function' ? timeoutMs() : timeoutMs, now) : undefined
  return { site, resolver: resolved.resolver, ...(resolved.row !== undefined && { nameRow: resolved.row }), mountedAt: now(), candidates, recordTypes: loadableTypes(resolved.records), ...(askAfter !== undefined && { askAfter }), ...(crossCheck !== undefined && { crossCheck }), ...(progress !== NO_PROGRESS && { progress }) }
}

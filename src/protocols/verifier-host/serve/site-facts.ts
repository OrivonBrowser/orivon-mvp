// What a mounted record says about itself: the types its rows could load, what its bytes were served from, and whether a page load must mount it again.

import { rootId } from '../../resolution/records.js'
import type { NameRecord, RecordType } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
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

// A tab whose page runs in a routed session that its own address did not ask for: a popup a routed page opened into its
// session, or a website opened "through my tunnel" in a temporary one. The page and what it opens stay in that session,
// so nothing of the visit leaves outside the tunnel unless the person says so. Pure over the tab's record.

import { originFromUrl } from '../../broker/policy/origin.js'
import { sanitizeDirectUrl } from '../browsing/omnibox.js'
import { routedOriginOfPage, temporaryOpenerOf } from '../route/leaving-routes.js'
import { isTemporaryRoutePartition } from '../route/temporary-routes.js'
import { partitionForTab } from './tab-partition.js'
import type { TabRecord } from './tab-types.js'

/** The session a tab is held in, and the routed origin whose page it came from. */
export interface HeldRoute {
  readonly origin: string
  readonly partition: string
}

type Held = Pick<TabRecord, 'partition' | 'heldRoute'>

/** Whether the tab stays in its session when its page goes to, or opens, an address with no session of its own. */
export function holdsRoute (record: Held): boolean {
  return record.partition !== undefined && (isTemporaryRoutePartition(record.partition) || record.heldRoute?.partition === record.partition)
}

/** The routed origin whose session holds the tab, undefined for a tab that is not held. */
export function heldBy (record: Held): string | undefined {
  if (!holdsRoute(record)) return undefined
  return isTemporaryRoutePartition(record.partition) ? temporaryOpenerOf(record.partition) : record.heldRoute?.origin
}

/** What a tab that the page at `url` opens into its own session is held by. */
export function routeForOpened (record: Held, url: string): HeldRoute | undefined {
  const { partition } = record
  if (partition === undefined) return undefined
  const origin = heldBy(record) ?? routedOriginOfPage(url, partition)
  return origin === undefined ? undefined : { origin, partition }
}

/**
 * The session a tab the browser itself opens at `url` from the tab of `record` (a duplicate, a link of its menu) has to
 * share with it, and the address as a tab loads it. Undefined when the tab is not held, or the address has a session of its own.
 */
export function keptRoute (record: Pick<TabRecord, 'partition' | 'heldRoute' | 'tunnelChoice'>, url: string): { readonly url: string, readonly route: HeldRoute } | undefined {
  const { partition } = record
  if (partition === undefined || !holdsRoute(record)) return undefined
  const target = sanitizeDirectUrl(url)
  if (target === null || originFromUrl(target) === null || partitionForTab(target, record.tunnelChoice) !== undefined) return undefined
  return { url: target, route: { origin: heldBy(record) ?? '', partition } }
}

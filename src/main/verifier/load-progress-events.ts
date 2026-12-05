// Where the steps of a load the verifier host reports go in main: the loading screen's store, and the report that tells the loads that ended.
// Apart from verifier-subsystem.ts so that wiring it takes one line there, and a test can read what it does without Electron.

import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { installAddress } from '../integrations/install-entry-points.js'
import { failRunningLoads, followShippedRows, loadReadings, recordLoadProgress } from '../loading-screen/load-progress-store.js'
import type { ListedRowIds, ShippedRows } from '../loading-screen/load-progress-store.js'
import type { PacketListing } from '../shipped-bundle/packet.js'
import { setLoadReader } from '../diagnostics/load-hook.js'
import type { ProcessEvents } from './process-supervisor.js'
import type { SupervisorEvents } from './host-supervisor.js'
import { exposeLoadProgress } from './test-seam.js'

/**
 * The id of every row the packets of `packets` add at a profile's first start, `<origin>#<declaration id>` for each id a listing names: a package's name under `orivon.` is held
 * only by the origin of its listing's address, so no row of a site the person added has one of these ids. A listing whose address is no site adds none.
 */
export function listedRowIds (packets: readonly Pick<PacketListing, 'address' | 'ids'>[]): ListedRowIds {
  return new Set(packets.flatMap((packet) => {
    const parsed = installAddress(packet.address)
    return parsed.ok ? packet.ids.map((id) => `${parsed.address.replace(/\/$/, '')}#${id}`) : []
  }))
}

/**
 * The supervisor's event for `load-progress`; also gives a report its way to read the loads that ended, and the store the rows of the registry that say which names a report may carry:
 * the built-in ones and the ones the packets this build lists add (`packets`), never one the person added.
 */
export function loadProgressEvents (rows: ShippedRows, packets: readonly Pick<PacketListing, 'address' | 'ids'>[] = PREINSTALLED_PACKETS): Pick<SupervisorEvents, 'loadProgress'> {
  followShippedRows(rows, listedRowIds(packets))
  setLoadReader(loadReadings)
  exposeLoadProgress(recordLoadProgress)
  return { loadProgress: recordLoadProgress }
}

/** `events`, but a host that goes down or to sleep ends the loads it was running as failed: nothing else would, and a screen would wait for them. */
export function stoppingLoads<Events extends ProcessEvents> (events: Events): Events {
  return {
    ...events,
    down: (reason, restarting) => { failRunningLoads(); events.down(reason, restarting) },
    idle: () => { failRunningLoads(); events.idle?.() }
  }
}

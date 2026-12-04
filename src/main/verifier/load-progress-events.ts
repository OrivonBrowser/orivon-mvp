// Where the steps of a load the verifier host reports go in main: the loading screen's store, and the report that tells the loads that ended.
// Apart from verifier-subsystem.ts so that wiring it takes one line there, and a test can read what it does without Electron.

import { failRunningLoads, followShippedRows, loadReadings, recordLoadProgress } from '../loading-screen/load-progress-store.js'
import type { ShippedRows } from '../loading-screen/load-progress-store.js'
import { setLoadReader } from '../diagnostics/load-hook.js'
import type { ProcessEvents } from './process-supervisor.js'
import type { SupervisorEvents } from './host-supervisor.js'
import { exposeLoadProgress } from './test-seam.js'

/** The supervisor's event for `load-progress`; also gives a report its way to read the loads that ended, and the store the rows of the registry that say which names a report may carry. */
export function loadProgressEvents (rows: ShippedRows): Pick<SupervisorEvents, 'loadProgress'> {
  followShippedRows(rows)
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

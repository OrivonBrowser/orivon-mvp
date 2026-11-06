// Where the steps of a load the verifier host reports go in main: the loading screen's store, and the report that tells the loads that ended.
// Apart from verifier-subsystem.ts so that wiring it takes one line there, and a test can read what it does without Electron.

import { loadReadings, recordLoadProgress } from '../loading-screen/load-progress-store.js'
import { setLoadReader } from '../diagnostics/load-hook.js'
import type { SupervisorEvents } from './host-supervisor.js'

/** The supervisor's event for `load-progress`; also gives a report its way to read the loads that ended. */
export function loadProgressEvents (): Pick<SupervisorEvents, 'loadProgress'> {
  setLoadReader(loadReadings)
  return { loadProgress: recordLoadProgress }
}

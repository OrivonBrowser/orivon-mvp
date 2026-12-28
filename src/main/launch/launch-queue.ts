// The launches asked of a browser that is still starting: a second start, a link or a document the system hands over. What arrived is kept and read
// once the start has ended, since an address may name a scheme that a package the build carries adds only then. Pure.
import { atStartup } from './launch-request.js'
import type { LaunchRequest } from './launch-request.js'

export interface LaunchQueue {
  /** Whether the start has ended. */
  readonly hasStarted: () => boolean
  /** The start has ended: what waited is read and answered, in the order it arrived. */
  readonly markStarted: () => void
  /** `read` makes the request out of what arrived; it is called once the start has ended, and undefined asks for nothing. */
  readonly ask: (read: () => LaunchRequest | undefined) => void
}

export function createLaunchQueue (open: (request: LaunchRequest) => void): LaunchQueue {
  let started = false
  let release: () => void = () => {}
  const startedUp = new Promise<void>((resolve) => { release = resolve })
  const waiting: Array<{ readonly read: () => LaunchRequest | undefined, readonly early: boolean }> = []
  return {
    hasStarted: () => started,
    markStarted: () => { started = true; release() },
    ask: (read) => {
      waiting.push({ read, early: !started })
      void startedUp.then(() => {
        for (const { read, early } of waiting.splice(0)) {
          const request = read()
          if (request !== undefined) open(early ? atStartup(request) : request)
        }
      }).catch((error: unknown) => { console.error('[main] opening a queued launch request failed:', error) })
    }
  }
}

// Puts the person's pinning service into this process as the browser's side of it: the three acts and the setup the package's GUI asks, each a call of PINNING_0_1, which the package's pinning integration
// answers. Nothing of the connection, the token or the request to the service is here: they are the integration's. The report's word on whether a service is set follows the service as it stands: every
// answer the acts get that tells it is told on, and the report asks once when it is built. Durable: it takes the router's door, the log and a clock.
import { setPinningReader, setPinningRefresh } from '../../../../main/diagnostics/pinning-hook.js'
import type { PinningService } from '../../../../main/announce/pin-port.js'
import type { StandardRouter } from '../../../../main/standards/standard-router.js'
import { PINNING_CODE } from '../../pinning/declaration.js'
import type { PinningSetup } from '../../pinning/pinning-setup.js'
import { createPinningClient } from './pinning-client.js'
import { PinningStats } from './pinning-stats.js'

/** The caller of PINNING_0_1: the browser's own, which may ask a group only the browser asks. */
const CALLER = 'internal:browser'
/** The longest a report waits to be told whether a service is set; a service that does not answer in it leaves the report with what was last known. */
export const REFRESH_WAIT_MS = 2_000

export interface PinningInputs {
  /** The router's door for the browser's own calls; read at each call, since the standards start after the package does. */
  readonly callInternal: () => StandardRouter['callInternal'] | undefined
  readonly log?: (line: string) => void
}

export interface InstalledPinning {
  readonly service: PinningService
  readonly setup: PinningSetup
  readonly stats: PinningStats
}

export function installPinning ({ callInternal, log = (line) => { console.log(line) } }: PinningInputs): InstalledPinning {
  let pinningSet = false
  const stats = new PinningStats(log, () => pinningSet)
  const ask = async (fn: string, args: readonly unknown[], signal?: AbortSignal): Promise<unknown> => {
    const door = callInternal()
    if (door === undefined) throw new Error('the standards have not started')
    return await door(CALLER, PINNING_CODE, fn, args, { background: true, ...(signal !== undefined && { signal }) })
  }
  const { service, setup, refresh } = createPinningClient({ ask, stats, standing: (set) => { pinningSet = set } })
  // The report's reading is synchronous: it holds the last answer the integration gave, and until it has answered, no service is set. The report asks once as it is built.
  void refresh() // orivon:floating-ok -- `refresh` catches every failure of the ask
  setPinningRefresh(async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([refresh(), new Promise<void>((resolve) => { timer = setTimeout(resolve, REFRESH_WAIT_MS) })])
    clearTimeout(timer)
  })
  setPinningReader(() => stats.reading())
  return { service, setup, stats }
}

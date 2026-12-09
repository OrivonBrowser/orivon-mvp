// Puts the person's pinning service into this process as the browser's side of it: the three acts and the setup the package's GUI asks, each a call of PINNING_0_1, which the package's pinning integration
// answers. Nothing of the connection, the token or the request to the service is here: they are the integration's. Durable: it takes the router's door, the log and a clock.
import { setPinningReader } from '../../../../main/diagnostics/pinning-hook.js'
import type { PinningService } from '../../../../main/announce/pin-port.js'
import type { StandardRouter } from '../../../../main/standards/standard-router.js'
import { PINNING_CODE } from '../../pinning/declaration.js'
import type { PinningSetup } from '../../pinning/pinning-setup.js'
import { createPinningClient } from './pinning-client.js'
import { PinningStats } from './pinning-stats.js'

/** The caller of PINNING_0_1: the browser's own, which may ask a group only the browser asks. */
const CALLER = 'internal:browser'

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
  const { service, setup } = createPinningClient({ ask, stats, refresh: (view) => { pinningSet = view.set } })
  // The report's reading is synchronous and the integration is asked once; until it has answered, no service is set.
  void setup.view().then((view) => { pinningSet = view.set }) // orivon:floating-ok -- `view` catches every failure of the ask and answers that no service is set
  setPinningReader(() => stats.reading())
  return { service, setup, stats }
}

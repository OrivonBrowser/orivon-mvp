// The router ports of one host (`orivonIntegration.router`): the router service of `../network/router-ports.ts` given what a host's page reads it
// from. Its grants are the broker's own, read at each ask for the principal the pool bound to the host; it is let go of when the ledger no longer covers
// a port (`onGrantsChanged`) and when the host ends. A test build asks no router: the answer is the one the suite says (`ethTestSeam`), and the port it
// is for is the port asked. No Electron.
import type { Broker } from '../../broker/broker-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import { createPortMapper } from '../network/port-mapper.js'
import type { PortMapper } from '../network/port-mapper.js'
import { createHostRouter } from '../network/router-ports.js'
import { standInMapper } from '../network/stand-in-mapper.js'
import type { HostRouter } from '../network/router-ports.js'
import { nodesRunThroughTunnel } from '../verifier/node-route.js'
import { ethTestSeam } from '../verifier/test-seam.js'

/** One mapper, for one port: the person's router, or the suite's stand-in in a test build. */
export const routerMapper = (): PortMapper => ethTestSeam() !== undefined ? standInMapper(() => ethTestSeam()?.routerMapping ?? ethTestSeam()?.ipfsNode?.mapping) : createPortMapper({ tunnel: nodesRunThroughTunnel })

export interface HostRouterOptions {
  readonly principal: Principal
  /** The broker, read when asked: the subsystem starts before it is published. */
  readonly broker: () => Broker
  /** Whether the integration may run now. */
  readonly runs: () => boolean
  readonly log: (line: string) => void
  readonly makeMapper?: () => PortMapper
}

/** The router of one host, kept level with the ledger. `closeAll` lets go of every port and stops listening to the ledger. */
export function createRouterOfHost (options: HostRouterOptions): Pick<HostRouter, 'open' | 'close' | 'closeAll'> {
  const { principal, broker, log } = options
  const router = createHostRouter({
    patterns: async () => (await broker().app.grants(principal)).find((grant) => grant.capability === 'tcp.router')?.patterns,
    makeMapper: options.makeMapper ?? routerMapper,
    runs: options.runs,
    log
  })
  let unsubscribe: (() => void) | undefined
  try {
    unsubscribe = broker().onGrantsChanged((origin) => { if (origin === principal) router.recheck().catch(() => {}) })
  } catch (error) {
    // No broker to listen to: a port the ledger stops covering is then let go of at the host's end alone.
    log(`[integration-host] a host's router ports cannot follow the grants: ${String(error)}`)
  }
  return {
    open: router.open,
    close: router.close,
    closeAll: async () => { unsubscribe?.(); unsubscribe = undefined; await router.closeAll() }
  }
}

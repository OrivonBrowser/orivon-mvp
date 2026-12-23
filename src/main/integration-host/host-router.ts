// The router ports of one host (`orivonIntegration.router`): the router service of `../network/router-ports.ts` given what a host's page reads it
// from. Its grants are the broker's own, read at each ask for the principal the pool bound to the host; it is let go of when the ledger no longer covers
// a port (`onGrantsChanged`) and when the host ends. A test build asks no router: the answer is the one the suite says (`ethTestSeam`), and the port it
// is for is the port asked. No Electron.
import type { Broker } from '../../broker/broker-contracts.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { TunnelKind } from '../route/route-state.js'
import { createPortMapper } from '../network/port-mapper.js'
import type { PortMapper } from '../network/port-mapper.js'
import { createHostRouter } from '../network/router-ports.js'
import { standInMapper } from '../network/stand-in-mapper.js'
import type { HostRouter } from '../network/router-ports.js'
import { ethTestSeam } from '../verifier/test-seam.js'

/** One mapper, for one port: the person's router, or the suite's stand-in in a test build. `follows` says whether the host's connections leave by a tunnel or a proxy, which asks no router. */
export const routerMapper = (follows: () => boolean): PortMapper => ethTestSeam() !== undefined ? standInMapper(() => ethTestSeam()?.routerMapping) : createPortMapper({ tunnel: follows })

export interface HostRouterOptions {
  readonly principal: Principal
  /** The broker, read when asked: the subsystem starts before it is published. */
  readonly broker: () => Broker
  /** Whether the integration may run now. */
  readonly runs: () => boolean
  /** The route the host runs on, when it is an instance on one (`HostSpec.route`): a host that leaves by a route asks no router for a port. */
  readonly route?: TunnelKind
  /** Whether the integration is a tunnel (`HostSpec.tunnel`): its host asks no router either. */
  readonly tunnel?: boolean
  /** The proxy the system sets. While it may carry what the host sends no router is asked: a port open to the internet at this computer's own address is what the proxy keeps from being seen (T20). */
  readonly proxy?: {
    readonly applies: () => boolean
    readonly onMoved: (listener: () => void) => () => void
    /** The proxy came, went or moved after the host asked for a port: what its page was told of the router no longer holds, and the host is to start again. */
    readonly startAgain: () => void
  }
  readonly log: (line: string) => void
  readonly makeMapper?: () => PortMapper
}

/** The router of one host, kept level with the ledger. `closeAll` lets go of every port and stops listening to the ledger. */
export function createRouterOfHost (options: HostRouterOptions): Pick<HostRouter, 'open' | 'close' | 'closeAll'> {
  const { principal, broker, log, proxy } = options
  let asked = false
  const router = createHostRouter({
    patterns: async () => (await broker().app.grants(principal)).find((grant) => grant.capability === 'tcp.router')?.patterns,
    makeMapper: options.makeMapper ?? (() => routerMapper(() => options.route !== undefined || options.tunnel === true || proxy?.applies() === true)),
    runs: options.runs,
    log
  })
  let unsubscribe: (() => void) | undefined
  // The emitter tells a change of an integration's grants as the origin that offers it (`grant-events.ts`), never as the principal: the host listens for what it is told for its own principal.
  const parsed = parsePrincipal(principal)
  const told = parsed?.kind === 'integration' ? parsed.origin : principal
  try {
    unsubscribe = broker().onGrantsChanged((origin) => { if (origin === told) router.recheck().catch(() => {}) }, 'router')
  } catch (error) {
    // No broker to listen to: a port the ledger stops covering is then let go of at the host's end alone.
    log(`[integration-host] a host's router ports cannot follow the grants: ${String(error)}`)
  }
  const stopFollowing = proxy?.onMoved(() => { if (asked) proxy.startAgain() })
  return {
    open: async (port) => { asked = true; return await router.open(port) },
    close: router.close,
    closeAll: async () => { unsubscribe?.(); unsubscribe = undefined; stopFollowing?.(); await router.closeAll() }
  }
}

// How the node's page learns which routing the person chose, and keeps its node on it. The choice is the package's own lookup-service switch, held in the browser's main
// process, and the page has no door to it but the values its host is lent (`../../../integrations/host-offer-wire.ts`, `OFFER_VALUES`): they answer the switch as it stands at each
// ask, whatever the page said of the earlier node, so a switch turned while the node runs is read the next time the page asks. Each start of the component asks, and a node that runs is asked about
// every few seconds: a switch that differs from the one the node started with ends the component and starts it again, which asks again.
// On selects the lookup services (delegated-ipfs.dev and cid.contact) beside the IPFS network, so they learn the content ids the node asks for. Off is the routing that asks
// no lookup service and only the IPFS network (`light-dht`): the page reads anything but a plain "on" as off at a start. Off does not make the node silent: it still connects to
// the peers it finds, which see this computer's address and what it asks them for, and it still asks the two plain-DNS resolvers its declaration names (`../declaration.ts`,
// `NODE_RESOLVERS`: 1.1.1.1:53 and 1.0.0.1:53), in plain text, whatever the switch and the Secure DNS setting say, so they learn the peer and provider host names it resolves.
// A read that fails while the node runs is read as off, as at a start: a node that started with the lookup services on is started again without them, so a switch turned off that
// cannot be read never leaves the lookup services asked; a node already without them stays as it is.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { routingOptions } from '../../../protocols/ipfs-node/protocol.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../lookup-service-offer.js'

/** How the page asks its own host: the page's `fetch` over a path of its own origin. */
export type ValuesFetch = (path: string) => Promise<Pick<Response, 'status' | 'json'>>

/** How often a running node is asked whether the switch changed. */
export const WATCH_MS = 2_000

/** The switch as the host's values say it now: on, off, or undefined when they cannot be read (no values lent, a request that fails, a text that is not the package's word). */
export async function lookupChoiceOf (ask: ValuesFetch): Promise<boolean | undefined> {
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status !== 200) return undefined
    const { values } = (await answer.json() ?? {}) as { values?: unknown }
    const text = typeof values === 'object' && values !== null ? (values as Record<string, unknown>)[LOOKUP_SERVICE_VALUE] : undefined
    return text === LOOKUP_ON ? true : text === LOOKUP_OFF ? false : undefined
  } catch {
    return undefined
  }
}

/** What the watch needs of the node: whether the component runs, and how to end it and start it again. */
export interface WatchedNode {
  readonly running: () => boolean
  readonly restart: () => Promise<void>
}

export interface RoutingChoice {
  /** The routing options the next start of the component takes: the switch read now, off when it cannot be read. What it read is what a later look compares the switch with. */
  readonly take: () => Promise<Readonly<Record<string, string>>>
  /** Looks at the switch while `node` runs, and restarts it when the switch is not what the start took. Returns how to stop. */
  readonly watch: (node: WatchedNode) => () => void
}

export interface RoutingDeps {
  readonly ask: ValuesFetch
  readonly everyMs?: number
  /** One line for the log of the page, which the report reads: what the routing is and why it changed, never an address. */
  readonly log?: (line: string) => void
}

export function createRoutingChoice ({ ask, everyMs = WATCH_MS, log = () => {} }: RoutingDeps): RoutingChoice {
  /** The switch the running node started with. */
  let started: boolean | undefined
  return {
    take: async () => {
      const read = await lookupChoiceOf(ask)
      started = read === true
      log(read === undefined ? '[ipfs-node] the lookup-service switch could not be read, so the node asks the IPFS network only' : `[ipfs-node] the node starts with the lookup services ${read ? 'on' : 'off'}`)
      return routingOptions(started)
    },
    watch: (node) => {
      let looking = false
      const look = async (): Promise<void> => {
        if (looking || !node.running()) return
        looking = true
        try {
          const now = await lookupChoiceOf(ask)
          // A node that ended while the page asked is started by its next connection, which asks again. A switch that cannot be read counts as off, as it does at a start.
          const wanted = now === true
          if (started !== undefined && wanted !== started && node.running()) {
            log(now === undefined
              ? '[ipfs-node] the lookup-service switch could not be read, so the node starts again asking the IPFS network only'
              : `[ipfs-node] the lookup-service switch was turned ${wanted ? 'on' : 'off'}, so the node starts again`)
            await node.restart()
          }
        } catch {
          // A restart that fails leaves the node as it was; the next look tries again.
        } finally {
          looking = false
        }
      }
      const timer = setInterval(() => { void look() }, everyMs)
      return () => { clearInterval(timer) }
    }
  }
}

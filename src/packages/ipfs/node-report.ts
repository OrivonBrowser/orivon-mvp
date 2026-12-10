// What the node's page tells the package's main side about itself (`OFFER_REPORT`): the node settings the person made on the package's page, which the browser reads, and where the node stands in being reached
// from the internet, which the report reads. Apart from `main/` and
// `node/` because both read it: the page builds the report and the main side takes it apart, and neither trusts the other's shape. Plain, so both run under plain vitest.
import type { PageReport } from '../../main/integration-host/host-offer.js'
import { PUNCH_FAILURES } from '../../protocols/ipfs-node/reach.js'
import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'
import { NODE_VALUE_KEYS } from './node-values.js'
import type { NodeValueKey, NodeValues } from './node-values.js'

/** The words of where the router stands with the node's port, and of how the node was last started to be reached: the page says them and the package's section of the report states them. */
export const MAPPING_WORDS = ['off', 'searching', 'mapped', 'none', 'not-public'] as const
export const VIA_WORDS = ['port', 'punch', 'none'] as const

/** What the node's page says of how the node is reached. */
export interface NodeReachReport {
  /** Where the router stands. */
  readonly mapping: MappingState
  /** How the node was last started to be reached. */
  readonly via: 'port' | 'punch' | 'none'
  /** Why the node was sent back from punching to listening in this run, or none. */
  readonly fellBack: PunchFailure | 'none'
  /** Whether a hole is punched when the router maps no port. */
  readonly punchable: boolean
  /** The TCP port the node listens on, when it has one. */
  readonly port: number | undefined
  /** Whether the node has run long enough for its peers' answers to count. */
  readonly settled: boolean
}

/** The key of the report that asks the main side to carry the person's earlier choice not to open a port as a withdrawal of the node's `tcp.router` grant: said until the main side took it, once. */
export const WITHDRAW_ROUTER_KEY = 'withdrawRouter'

/** What the page knows of its node's reach, as the report carries it. `port` is 0 for none, which no port is. */
export interface PageReach {
  readonly mapping: MappingState
  readonly via: 'port' | 'punch' | 'none'
  readonly fellBack: PunchFailure | 'none'
  readonly punchable: boolean
  readonly port: number | undefined
  readonly settled: boolean
}

/** The report the page sends: its settings and its reach, as flat scalars, and the withdrawal of the router grant while the earlier choice not to open a port is still owed. */
export function reportOf (values: NodeValues, reach: PageReach, withdrawRouter = false): PageReport {
  return {
    ...(withdrawRouter && { [WITHDRAW_ROUTER_KEY]: true }),
    lookupService: values.lookupService,
    publishRelay: values.publishRelay,
    keepAnnounced: values.keepAnnounced,
    mapping: reach.mapping.state,
    mappedPort: reach.mapping.state === 'mapped' ? reach.mapping.port : 0,
    via: reach.via,
    fellBack: reach.fellBack,
    punchable: reach.punchable,
    port: reach.port ?? 0,
    settled: reach.settled
  }
}

/** Whether a report asks for the earlier choice not to open a port to be carried as a withdrawal of the router grant. */
export const withdrawsRouter = (report: PageReport): boolean => report[WITHDRAW_ROUTER_KEY] === true

const isPort = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65_535

/** The reach a report holds, or undefined when any word of it is not one the page says. */
export function reachOfReport (report: PageReport): NodeReachReport | undefined {
  const { mapping, mappedPort, via, fellBack, punchable, port, settled } = report
  if (!(MAPPING_WORDS as readonly unknown[]).includes(mapping) || !(VIA_WORDS as readonly unknown[]).includes(via)) return undefined
  if (fellBack !== 'none' && !(PUNCH_FAILURES as readonly unknown[]).includes(fellBack)) return undefined
  if (typeof punchable !== 'boolean' || typeof settled !== 'boolean') return undefined
  if (port !== 0 && !isPort(port)) return undefined
  const state: MappingState | undefined = mapping === 'mapped' ? (isPort(mappedPort) ? { state: 'mapped', port: mappedPort } : undefined) : { state: mapping as 'off' | 'searching' | 'none' | 'not-public' }
  if (state === undefined) return undefined
  return { mapping: state, via: via as PageReach['via'], fellBack: fellBack as PageReach['fellBack'], punchable, port: port === 0 ? undefined : port as number, settled }
}

/** The settings a report holds, each as the page says it; one that is not there is left out. Whether a value is one a setting takes is the setting's to say. */
export function valuesOfReport (report: PageReport): Partial<Record<NodeValueKey, boolean | string>> {
  const held: Partial<Record<NodeValueKey, boolean | string>> = {}
  for (const key of NODE_VALUE_KEYS) {
    const value = report[key]
    if (typeof value === 'boolean' || typeof value === 'string') held[key] = value
  }
  return held
}


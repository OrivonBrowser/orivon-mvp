// What the node's page tells the package's main side about itself (`OFFER_REPORT`): the node settings the person made on the package's page, which the browser reads, and where the node stands in being reached
// from the internet, which the report reads. The page also reads three lent words (`punch-failed`, `publish-yes`, `publish-held`) that the main side lends none of now. Apart from `main/` and
// `node/` because both read it: the page builds the report and the main side takes it apart, and neither trusts the other's shape. Plain, so both run under plain vitest.
import type { PageReport } from '../../main/integration-host/host-offer.js'
import type { NodeReachReport } from '../../main/announce/node-reach-hook.js'
import { PUNCH_FAILURES } from '../../protocols/ipfs-node/reach.js'
import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'
import { NODE_VALUE_KEYS } from './node-values.js'
import type { NodeValueKey, NodeValues } from './node-values.js'

/** The lent word that names the cause of punching failing, as the node said it; the page falls back to listening on it. The main side lends none now. */
export const PUNCH_FAILED_VALUE = 'punch-failed'

/** The lent words for the person's yes count to publishing (absent for none) and `PUBLISH_HELD` while the node holds something it announces (absent otherwise). The main side lends none now. */
export const PUBLISH_YES_VALUE = 'publish-yes'
export const PUBLISH_HELD_VALUE = 'publish-held'
export const PUBLISH_HELD = 'held'

/** What the lent values say of publishing: the yeses taken and whether the node holds something it announces. */
export interface PublishingTold {
  readonly yes: number
  readonly held: boolean
}

const MAPPINGS = ['off', 'searching', 'mapped', 'none', 'not-public'] as const
const VIAS = ['port', 'punch', 'none'] as const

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
  if (!(MAPPINGS as readonly unknown[]).includes(mapping) || !(VIAS as readonly unknown[]).includes(via)) return undefined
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

/** What the person's yes count and the held word of the values lent say of publishing: the yeses taken (zero when none or when the word is not a count) and whether the node holds something it announces. */
export function toldOfValues (values: Readonly<Record<string, string>>): PublishingTold {
  const count = Number(values[PUBLISH_YES_VALUE])
  return { yes: Number.isSafeInteger(count) && count > 0 ? count : 0, held: values[PUBLISH_HELD_VALUE] === PUBLISH_HELD }
}

// The network nodes that run on this computer as the Available networks popup reads them: each installed row that says it runs here, one for each declaration, with its words, its
// health, whether a row of "Load sites from" reads through it and its host's process. Pure: every source comes in, so a spec drives it with fixture rows.

import type { Principal } from '../../broker/policy/principal.js'
import type { WayWord } from '../../broker/system-proxy/way.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { localNodes, nodeSwitchIsOn, rowsReadingThrough } from '../integrations/node-readers.js'
import type { ProcessInfo } from '../verifier/process-supervisor.js'
import type { NodeRow } from './networks-source.js'

export interface NodeRowInputs {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
  /** The one line the package of the site that offers the node gives of itself. */
  readonly summaryOf: (origin: string | undefined) => string | undefined
  /** The icon the install vetted for the declaration `id`, as a `data:` URL. */
  readonly iconOf: (id: string) => string | undefined
  /** The process of the node's host, while one runs. */
  readonly processOf: (principal: Principal) => ProcessInfo | undefined
  /** How the node's connections fare at the proxy the system sets, once one went that way. */
  readonly atProxyOf?: (principal: Principal) => WayWord | undefined
  /** Whether the build carries the site that offers `origin`: a report names its nodes. */
  readonly carried: (origin: string | undefined) => boolean
}

/** The health of a declaration that answers several codes: the first row that does not work decides, else the first row. */
function healthOfDeclaration (rows: readonly IntegrationEntry[], healthOf: NodeRowInputs['healthOf']): IntegrationHealth {
  const healths = rows.map(healthOf)
  return healths.find((health) => health.status !== 'working') ?? healths[0] ?? { status: 'working' }
}

/** The node rows of the registry now, in its order. */
export function nodeRowsOf (inputs: NodeRowInputs): NodeRow[] {
  const entries = inputs.entries()
  return localNodes(entries).map((node): NodeRow => {
    const own = entries.filter((entry) => entry.id === node.id)
    const summary = inputs.summaryOf(node.origin)
    const iconUrl = inputs.iconOf(node.id)
    const processInfo = node.principal === undefined ? undefined : inputs.processOf(node.principal)
    const atProxy = node.principal === undefined ? undefined : inputs.atProxyOf?.(node.principal)
    return {
      id: node.id,
      name: node.name,
      ...(summary === undefined ? {} : { summary }),
      ...(iconUrl === undefined ? {} : { iconUrl }),
      health: healthOfDeclaration(own, inputs.healthOf),
      on: nodeSwitchIsOn(entries, inputs.revocationOf, node),
      read: rowsReadingThrough(entries, inputs.revocationOf, node).length > 0,
      ...(processInfo === undefined ? {} : { processInfo }),
      ...(atProxy === undefined ? {} : { atProxy }),
      ...(inputs.carried(node.origin) ? { shipped: true as const } : {})
    }
  })
}

// The Swarm node runs only while the person's Swarm row is on: the row of "Load sites from" that reads Swarm through the node on this computer. The node is an integration of its own,
// a page the browser starts with itself while any row of it lets a host run (a row that is not Off) and which holds its API port from then on, and any site or app granted its code
// can call it. So a person who switched Swarm off would otherwise have a node listening and answering the first call. This keeps the node's rows in step with the person's row: they are
// switched Off whenever the Swarm row is Off or is not in the registry (a packet that arrives late brings its rows in whatever order), which puts the page to sleep and leaves no row
// to answer a call of its code, and switched On when the person turns the Swarm row on. A node row the person turned Off or On in Integrations while the Swarm row stays on is left as
// they set it. Tied to Electron through the registry service it reads.
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { SWARM_NODE_ID, SWARM_READER_ID, SWARM_RECORD } from '../integration/declaration.js'

/** What the follower reads of the registry and changes in it. */
export type NodeRowRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange'>

/**
 * Keeps the rows of the node's integration, the one this package added from `origin`, as the person's Swarm row says, now and at every change of the registry. Returns how to stop.
 * A refusal (rows that cannot be kept) leaves the node's rows as they are and is logged once for each reason; every switch it makes is logged with its reason, for the report.
 */
export function followNodeRow (registry: NodeRowRegistry, origin: string, log: (message: string) => void = (message) => { console.warn(message) }): () => void {
  const personsRow = loadRowEntryId(origin, SWARM_READER_ID, SWARM_RECORD)
  const isNodeRow = (entry: IntegrationEntry): boolean => entry.type === 'network-node' && !entry.builtIn && entry.origin === origin && entry.declaration?.id === SWARM_NODE_ID
  /** Whether the Swarm row was not Off when the registry was last looked at; undefined before the first look. */
  let wasOn: boolean | undefined
  let settling = false
  let lastRefusal: string | undefined

  const settle = (): void => {
    if (settling) return
    const entries = registry.entries()
    const row = entries.find((entry) => entry.id === personsRow)
    const on = row !== undefined && row.state !== 'off'
    const turnedOn = on && wasOn === false
    wasOn = on
    const nodes = entries.filter(isNodeRow)
    // Switched On only the rows the follower or the person left Off, and only for a code no other node row already runs: the person's own choice of a node is never made idle by this.
    // Switched Off every row that lets the host run, an Ask row as well as an On one.
    const targets = on
      ? (turnedOn ? nodes.filter((node) => node.state === 'off' && !entries.some((other) => other.type === 'network-node' && other.key === node.key && other.id !== node.id && other.state === 'on')) : [])
      : nodes.filter((node) => node.state !== 'off')
    if (targets.length === 0) return
    const state: EntryState = on ? 'on' : 'off'
    settling = true
    try {
      const result = registry.change((rows) => targets.reduce<RegistryEdit>((edit, node) => edit.ok ? setState(edit.entries, node, state) : edit, { ok: true, entries: rows }))
      if (result.ok) {
        lastRefusal = undefined
        log(on ? '[swarm] the Swarm node is switched on: the Swarm row is on' : `[swarm] the Swarm node is switched off: the Swarm row is Off ${row === undefined ? '(it is not in the registry)' : 'in Integrations under Loading'}, so nothing starts the node or answers its code`)
      } else if (result.reason !== lastRefusal) {
        lastRefusal = result.reason
        log(`[swarm] the Swarm node's rows could not be switched ${state} to follow the Swarm row (${result.reason})`)
      }
    } finally {
      settling = false
    }
  }

  settle()
  return registry.onChange(settle)
}

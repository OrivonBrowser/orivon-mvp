// The IPFS node runs only while the person's node row is on: the row of "Load sites from" that reads IPFS through the node on this computer. The node is an integration of its
// own, a page the browser starts with itself once any row of it is not Off and which holds its API port from then on, so a person who chose public gateways would otherwise have
// a node listening and answering the first connection. This keeps the node's rows in step with the person's: they are switched Off whenever the node row is Off or not in the
// registry (a packet that arrives late brings its rows in whatever order), and switched On when the person turns the node row on. A node row the person turned Off or On in Integrations
// while the node row stays on is left as they set it. Tied to Electron through the registry service it reads.
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../integration/declaration.js'
import { IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'

/** What the follower reads of the registry and changes in it. */
export type NodeRowRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange'>

/**
 * Keeps the rows of the node's integration, the one this package added from `origin`, as the person's node row says, now and at every change of the registry. Returns how to stop.
 * A refusal (rows that cannot be kept, a private window) leaves the node's rows as they are and is logged once for each reason.
 */
export function followNodeRow (registry: NodeRowRegistry, origin: string, log: (message: string) => void = (message) => { console.warn(message) }): () => void {
  const personsRow = loadRowEntryId(origin, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW)
  const isNodeRow = (entry: IntegrationEntry): boolean => entry.type === 'network-node' && !entry.builtIn && entry.origin === origin && entry.declaration?.id === IPFS_NODE_DECLARATION_ID
  /** Whether the node row was on when the registry was last looked at; undefined before the first look. */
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
    // Turned On only the rows the follower or the person left Off, and only for a code no other node row already runs: the person's own choice of a node is never made idle by this.
    const targets = on
      ? (turnedOn ? nodes.filter((node) => node.state === 'off' && !entries.some((other) => other.type === 'network-node' && other.key === node.key && other.id !== node.id && other.state === 'on')) : [])
      : nodes.filter((node) => node.state === 'on')
    if (targets.length === 0) return
    const state: EntryState = on ? 'on' : 'off'
    settling = true
    try {
      const result = registry.change((rows) => targets.reduce<RegistryEdit>((edit, node) => edit.ok ? setState(edit.entries, node, state) : edit, { ok: true, entries: rows }))
      if (result.ok) lastRefusal = undefined
      else if (result.reason !== lastRefusal) {
        lastRefusal = result.reason
        log(`[ipfs] the IPFS node's rows could not be switched ${state} to follow the node row (${result.reason})`)
      }
    } finally {
      settling = false
    }
  }

  settle()
  return registry.onChange(settle)
}

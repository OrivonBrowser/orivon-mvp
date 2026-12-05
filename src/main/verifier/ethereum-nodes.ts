// The Ethereum nodes that answer a name, in the person's order, as the verifier host is told of them. The order is the standards'
// own for the module code (the registry's rows that are on), so a node the person moves up reads their names at once. The host never
// learns a provider's id: it is handed a short handle for each node, and main maps a handle back only for the list it last sent (`code-call-answerer.ts`).

import { createHash } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { installedNodeName } from '../../protocols/resolution/records.js'
import { MAX_ETH_PROVIDERS } from '../../protocols/verifier-host/protocol.js'
import type { EthNodeState, EthProviderEntry } from '../../protocols/verifier-host/protocol.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { BuiltinHealth } from '../integrations/builtin-health.js'
import type { CodeProvider, ProviderTable } from '../standards/standard-router.js'

const MODULE_CODE = 'ETH_NET_0_1'

export interface EthereumNodesDeps {
  /** The standards' provider table and the groups the read-only code keeps; undefined until the standards exist. */
  readonly standards: () => { readonly providers: Pick<ProviderTable, 'providersFor'>, readonly groupsOf: (code: string) => readonly string[] } | undefined
  /** Why the node with this provider id cannot answer yet, when its health says so. */
  readonly stateOf?: (providerId: string) => EthNodeState | undefined
  /** Tells the running host the new list; false when no host runs, whose next start is given the list in its config. */
  readonly send: (providers: readonly EthProviderEntry[]) => void
  readonly log?: (message: string) => void
}

export interface EthereumNodes {
  /** The list a host started now is given: absent until the standards exist, when the host asks the light client alone. */
  readonly entries: () => readonly EthProviderEntry[] | undefined
  /** The registry changed: the host is told when the list is not the one it holds. */
  readonly changed: () => void
  /** The provider behind a handle of the list last handed out. */
  readonly providerOf: (handle: string) => string | undefined
  /** The registry row and the name of the node behind a handle of the list last handed out, for the rating that holds a page to the node that proved its name. */
  readonly rowOf: (handle: string) => { readonly row: string, readonly name: string } | undefined
  /** The handle a provider goes by: the one the list gave it, and the same handle for a provider the list does not hold, which `providerOf` and `rowOf` then answer nothing for. */
  readonly handleOf: (provider: string) => string
}

/** The registry row a provider id stands for: `<origin>#<declarationId>` for an installed integration, the id itself for a row Orivon ships. */
export function rowOfProvider (providerId: string): string {
  const parsed = parsePrincipal(providerId)
  return parsed?.kind === 'integration' ? `${parsed.origin}#${parsed.declarationId}` : providerId
}

/** Why the node behind `row` cannot answer yet, read from its health: still starting, or needing something done before it answers (a node still syncing). */
export function ethNodeStateFrom (row: IntegrationEntry | undefined, health: Pick<BuiltinHealth, 'healthOf'> | undefined): EthNodeState | undefined {
  const status = row === undefined ? undefined : health?.healthOf(row).status
  return status === 'starting' ? 'starting' : status === 'needs-setup' ? 'syncing' : undefined
}

const handleOf = (id: string): string => `n${createHash('sha256').update(id).digest('hex').slice(0, 12)}`

/** Whether `provider` answers every group the read-only code keeps: a node declared for a profile answers only the groups of it. */
function answersReads (provider: CodeProvider, groups: readonly string[]): boolean {
  const kept = provider.groups !== undefined && Object.hasOwn(provider.groups, MODULE_CODE) ? provider.groups[MODULE_CODE] : undefined
  return kept === undefined || groups.every((group) => kept.includes(group))
}

export function createEthereumNodes (deps: EthereumNodesDeps): EthereumNodes {
  const log = deps.log ?? ((message) => { console.warn(message) })
  let handed: readonly EthProviderEntry[] | undefined
  const behind = new Map<string, string>()
  const named = new Map<string, string>()

  function read (): { readonly list: readonly EthProviderEntry[], readonly map: ReadonlyMap<string, string> } | undefined {
    const standards = deps.standards()
    if (standards === undefined) return undefined
    const groups = standards.groupsOf('ETH_NET_0_1_READONLY')
    const seen = new Set<string>()
    const map = new Map<string, string>()
    const list: EthProviderEntry[] = []
    for (const provider of standards.providers.providersFor(MODULE_CODE)) {
      if (seen.has(provider.id) || !provider.codes.includes(MODULE_CODE) || !answersReads(provider, groups)) continue
      seen.add(provider.id)
      if (list.length >= MAX_ETH_PROVIDERS) {
        log('[verifier] more Ethereum nodes than the verifier host is told of; the last are not asked')
        break
      }
      const handle = handleOf(provider.id)
      if (map.has(handle)) {
        log('[verifier] two Ethereum nodes have the same handle; the second is not asked')
        continue
      }
      map.set(handle, provider.id)
      const state = deps.stateOf?.(provider.id)
      list.push({ kind: 'node', handle, name: installedNodeName(provider.name), ...(state !== undefined && { state }) })
    }
    return { list, map }
  }

  function keep (found: NonNullable<ReturnType<typeof read>>): void {
    handed = found.list
    behind.clear()
    named.clear()
    for (const [handle, id] of found.map) behind.set(handle, id)
    for (const entry of found.list) if (entry.kind === 'node') named.set(entry.handle, entry.name)
  }

  return {
    entries () {
      const found = read()
      if (found === undefined) return undefined
      keep(found)
      return found.list
    },
    changed () {
      const found = read()
      if (found === undefined || JSON.stringify(found.list) === JSON.stringify(handed)) return
      keep(found)
      deps.send(found.list)
    },
    providerOf: (handle) => behind.get(handle),
    rowOf: (handle) => {
      const id = behind.get(handle)
      return id === undefined ? undefined : { row: rowOfProvider(id), name: named.get(handle) ?? 'Ethereum node' }
    },
    handleOf
  }
}

// The Ethereum nodes that answer a name, in the person's order, as the verifier host is told of them. The order is the standards'
// own for the module code (the registry's rows that are on, the light client among them), so a node the person moves above the light
// client reads their names at once. The host never learns a provider's id: it is handed a short handle for each node that is not the
// light client, and main maps a handle back only for the list it last sent (`code-call-answerer.ts`).

import { createHash } from 'node:crypto'
import { MAX_NODE_NAME } from '../../protocols/resolution/records.js'
import { MAX_ETH_PROVIDERS } from '../../protocols/verifier-host/protocol.js'
import type { EthNodeState, EthProviderEntry, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { BuiltinHealth } from '../integrations/builtin-health.js'
import { ETH_NET_PROVIDER_ID } from '../standards/builtin-providers/eth-net.js'
import type { CodeProvider, ProviderTable } from '../standards/standard-router.js'
import type { StandardsService } from '../standards/standards-service.js'
import { createCodeCallAnswerer } from './code-call-answerer.js'
import type { CodeCallAnswerer } from './code-call-answerer.js'

const MODULE_CODE = 'ETH_NET_0_1'
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/gu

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
}

/** Why the node behind `row` cannot answer yet, read from its health: still starting, or needing something done before it answers (a node still syncing). */
export function ethNodeStateFrom (row: IntegrationEntry | undefined, health: Pick<BuiltinHealth, 'healthOf'> | undefined): EthNodeState | undefined {
  const status = row === undefined ? undefined : health?.healthOf(row).status
  return status === 'starting' ? 'starting' : status === 'needs-setup' ? 'syncing' : undefined
}

const handleOf = (id: string): string => `n${createHash('sha256').update(id).digest('hex').slice(0, 12)}`

function nameOf (provider: CodeProvider): string {
  const shown = provider.name.replace(UNSHOWABLE, '').trim().slice(0, MAX_NODE_NAME).trim()
  return shown === '' ? 'Ethereum node' : shown
}

/** Whether `provider` answers every group the read-only code keeps: a node declared for a profile answers only the groups of it. */
function answersReads (provider: CodeProvider, groups: readonly string[]): boolean {
  const kept = provider.groups !== undefined && Object.hasOwn(provider.groups, MODULE_CODE) ? provider.groups[MODULE_CODE] : undefined
  return kept === undefined || groups.every((group) => kept.includes(group))
}

export function createEthereumNodes (deps: EthereumNodesDeps): EthereumNodes {
  const log = deps.log ?? ((message) => { console.warn(message) })
  let handed: readonly EthProviderEntry[] | undefined
  const behind = new Map<string, string>()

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
      if (provider.id === ETH_NET_PROVIDER_ID) {
        list.push({ kind: 'helios' })
        continue
      }
      const handle = handleOf(provider.id)
      if (map.has(handle)) {
        log('[verifier] two Ethereum nodes have the same handle; the second is not asked')
        continue
      }
      map.set(handle, provider.id)
      const state = deps.stateOf?.(provider.id)
      list.push({ kind: 'node', handle, name: nameOf(provider), ...(state !== undefined && { state }) })
    }
    return { list, map }
  }

  function keep (found: NonNullable<ReturnType<typeof read>>): void {
    handed = found.list
    behind.clear()
    for (const [handle, id] of found.map) behind.set(handle, id)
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
    providerOf: (handle) => behind.get(handle)
  }
}

/** The nodes and the answerer of the host's calls to them, over the standards as they exist when asked. `send` reaches the host, and says nothing when none runs. */
export function createEthereumNodeService (deps: { readonly standardsOf: () => StandardsService | undefined, readonly send: (message: ToHost) => void, readonly stateOf?: (providerId: string) => EthNodeState | undefined }): { readonly nodes: EthereumNodes, readonly calls: CodeCallAnswerer } {
  const nodes = createEthereumNodes({
    standards: () => {
      const standards = deps.standardsOf()
      return standards === undefined ? undefined : { providers: standards.providers, groupsOf: (code) => standards.view.groupsFor(code) }
    },
    send: (providers) => { deps.send({ type: 'eth-providers', providers }) },
    ...(deps.stateOf !== undefined && { stateOf: deps.stateOf })
  })
  return { nodes, calls: createCodeCallAnswerer({ router: () => deps.standardsOf()?.router, providerOf: nodes.providerOf, reply: deps.send }) }
}

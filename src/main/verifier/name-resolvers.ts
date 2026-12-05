// The rows of the groups of name resolvers, as the verifier host is told of them: every group in the person's order, each row an installed resolver, the host's
// own (Orivon's ENS) or the built-in engine, with its state. A row of a group is never left out: one main cannot map to a provider that answers a names code is
// sent as a row that fails when asked, in its place. The host never learns a provider's id: it is handed a short handle for each resolver, and main maps a handle
// back only for the list it last sent (`code-call-answerer.ts`), and only for a row that is on.

import { createHash } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { opensConnection } from '../integrations/reach-tables.js'
import { usesOf } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { NameGroup } from '../../protocols/name-router.js'
import type { NameOutcome } from '../../protocols/name-outcome.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { ETH_READONLY_CODE, MAX_NAME_RESOLVERS } from '../../protocols/verifier-host/protocol.js'
import type { NameChainEntry, NamesCode } from '../../protocols/verifier-host/protocol.js'
import { outcomeFits } from './name-outcome-check.js'
import { codeOf, providerOf } from './name-row-code.js'

/** The provider a handle stands for, the namespace it was made for, and the names code it may be asked over. */
export interface NamesRoute {
  readonly provider: string
  readonly namespace: string
  readonly code: NamesCode
}

export interface NameResolversDeps {
  /** The groups of the name router, in the person's order. */
  readonly groups: () => readonly NameGroup[]
  /** The row of the registry a router row stands for: the integration `id`, installed under the group's `key`. */
  readonly entryOf: (id: string, key: string) => IntegrationEntry | undefined
  /** Tells the running host the new list; says nothing when none runs, whose next start is given the list in its config. */
  readonly send: (resolvers: readonly NameChainEntry[]) => void
  readonly log?: (message: string) => void
}

/** The row of the router a handle stands for: its registry id, and the name the person reads it under (an installed row's never passes for one Orivon ships). */
export interface NameRow {
  readonly row: string
  readonly name: string
}

export interface NameResolvers {
  /** The list a host started now is given. */
  readonly entries: () => readonly NameChainEntry[]
  /** The registry changed: the host is told when the list is not the one it holds. */
  readonly changed: () => void
  /** The provider, namespace and code behind a handle of the list last handed out. */
  readonly routeOf: (handle: string) => NamesRoute | undefined
  /** The row behind a handle of the list last handed out, whatever its state: the row a mount says chose its records. Undefined for a handle that list does not hold. */
  readonly rowOf: (handle: string) => NameRow | undefined
  /** The names the resolvers of the list last handed out are shown under: the only ones a record may be credited to. */
  readonly names: () => ReadonlySet<string>
  /** Whether a namespace has a group of its own in the list last handed out: a name of one is never the row of `*`'s to answer. */
  readonly hasGroup: (namespace: string) => boolean
  /** Whether the outcome the host gave for `host` is one the list last handed out allows (`outcomeFits`). */
  readonly admits: (host: string, outcome: NameOutcome) => boolean
}

/** Whether the row reads the person's Ethereum nodes through the standard Ethereum read code and opens no connection of its own: what the person's choice to run Ethereum outside the tunnel applies to. */
const readsEthereumNodes = (entry: IntegrationEntry): boolean => !opensConnection(entry) && entry.declaration !== undefined && usesOf(entry.declaration).some((use) => use.code === ETH_READONLY_CODE)

const handleOf = (id: string, namespace: string): string => `r${createHash('sha256').update(`${id}\n${namespace}`).digest('hex').slice(0, 12)}`

export function createNameResolvers (deps: NameResolversDeps): NameResolvers {
  const log = deps.log ?? ((message) => { console.warn(message) })
  const told = new Set<string>()
  const said = (line: string): void => {
    if (told.has(line)) return
    told.add(line)
    log(line)
  }
  let handed: readonly NameChainEntry[] | undefined
  const behind = new Map<string, NamesRoute>()
  let shown = new Set<string>()
  let named: ReadonlyMap<string, NameRow> = new Map()

  function read (): { readonly list: readonly NameChainEntry[], readonly map: ReadonlyMap<string, NamesRoute>, readonly names: ReadonlySet<string>, readonly rows: ReadonlyMap<string, NameRow> } {
    const map = new Map<string, NamesRoute>()
    const names = new Set<string>()
    const rows = new Map<string, NameRow>()
    const list: NameChainEntry[] = []
    for (const group of deps.groups()) {
      for (const row of group.rows) {
        if (list.length >= MAX_NAME_RESOLVERS) {
          said('[verifier] more name resolvers than the verifier host is told of; the last are not asked')
          return { list, map, names, rows }
        }
        if (row.kind === 'engine') {
          list.push({ namespace: group.key, kind: 'engine', state: row.state === 'off' ? 'off' : 'on' })
          continue
        }
        const handle = handleOf(row.id, group.key)
        const entry = deps.entryOf(row.id, group.key)
        const provider = entry === undefined ? undefined : providerOf(entry)
        const own = false
        const code = entry === undefined ? undefined : codeOf(entry)
        if (entry === undefined || (!own && (provider === undefined || parsePrincipal(provider)?.kind !== 'integration' || code === undefined))) {
          said(`[verifier] the name resolver ${entry?.id ?? row.id} is sent to the verifier host as a row that cannot be asked: it is not an installed resolver that provides a names code`)
          list.push({ namespace: group.key, handle, name: integrationSourceName(entry?.name ?? ''), reaches: false, state: row.state, unaskable: true })
          continue
        }
        rows.set(handle, { row: entry.id, name: entry.builtIn ? entry.name : integrationSourceName(entry.name) })
        if (!own && !map.has(handle) && provider !== undefined && code !== undefined && row.state === 'on') map.set(handle, { provider, namespace: group.key, code })
        if (!own) names.add(integrationSourceName(entry.name))
        list.push({
          namespace: group.key,
          handle,
          name: integrationSourceName(entry.name),
          reaches: opensConnection(entry),
          state: row.state,
          ...(code === undefined ? {} : { code }),
          ...(own ? { own: true as const } : {}),
          ...(readsEthereumNodes(entry) ? { ethereum: true as const } : {})
        })
      }
    }
    return { list, map, names, rows }
  }

  function keep (found: ReturnType<typeof read>): void {
    handed = found.list
    shown = new Set(found.names)
    named = found.rows
    behind.clear()
    for (const [handle, route] of found.map) behind.set(handle, route)
  }

  return {
    entries () {
      const found = read()
      keep(found)
      return found.list
    },
    changed () {
      const found = read()
      if (JSON.stringify(found.list) === JSON.stringify(handed ?? [])) return
      keep(found)
      deps.send(found.list)
    },
    routeOf: (handle) => behind.get(handle),
    rowOf: (handle) => named.get(handle),
    names: () => shown,
    hasGroup: (namespace) => (handed ?? []).some((entry) => entry.namespace === namespace),
    admits: (host, outcome) => outcomeFits(host, outcome, handed ?? [])
  }
}

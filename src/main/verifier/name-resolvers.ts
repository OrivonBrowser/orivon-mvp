// The rows of the groups of name resolvers, as the verifier host is told of them: every group in the person's order, each row an installed resolver, the host's
// own (Orivon's ENS) or the built-in engine, with its state. The host never learns a provider's id: it is handed a short handle for each resolver, and main
// maps a handle back only for the list it last sent (`code-call-answerer.ts`), and only for a row that is on.

import { createHash } from 'node:crypto'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { entryProvides, entryUses } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { NameGroup } from '../../protocols/name-router.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { MAX_NAME_RESOLVERS, NAMES_CODES } from '../../protocols/verifier-host/protocol.js'
import type { NameChainEntry, NamesCode } from '../../protocols/verifier-host/protocol.js'
import { BUILTIN_ROW_PROVIDERS } from '../standards/builtin-providers/builtin-connection.js'
import { ENS_PROVIDER_ID } from '../standards/builtin-providers/names.js'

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

export interface NameResolvers {
  /** The list a host started now is given. */
  readonly entries: () => readonly NameChainEntry[]
  /** The registry changed: the host is told when the list is not the one it holds. */
  readonly changed: () => void
  /** The provider, namespace and code behind a handle of the list last handed out. */
  readonly routeOf: (handle: string) => NamesRoute | undefined
  /** The names the resolvers of the list last handed out are shown under: the only ones a record may be credited to. */
  readonly names: () => ReadonlySet<string>
}

const handleOf = (id: string, namespace: string): string => `r${createHash('sha256').update(`${id}\n${namespace}`).digest('hex').slice(0, 12)}`

/** The highest names code the row provides, or undefined when it provides none. */
function codeOf (entry: IntegrationEntry): NamesCode | undefined {
  const provided = new Set(entryProvides(entry).map((code) => moduleCodeOf(code)))
  return NAMES_CODES.find((code) => provided.has(code))
}

/** The host's own resolvers answer this row: the identity of its provider says so, whatever the build ships. */
const isOwn = (entry: IntegrationEntry): boolean => entry.builtIn && BUILTIN_ROW_PROVIDERS[entry.id] === ENS_PROVIDER_ID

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

  function read (): { readonly list: readonly NameChainEntry[], readonly map: ReadonlyMap<string, NamesRoute>, readonly names: ReadonlySet<string> } {
    const map = new Map<string, NamesRoute>()
    const names = new Set<string>()
    const list: NameChainEntry[] = []
    for (const group of deps.groups()) {
      for (const row of group.rows) {
        if (list.length >= MAX_NAME_RESOLVERS) {
          said('[verifier] more name resolvers than the verifier host is told of; the last are not asked')
          return { list, map, names }
        }
        if (row.kind === 'engine') {
          list.push({ namespace: group.key, kind: 'engine', state: row.state === 'off' ? 'off' : 'on' })
          continue
        }
        const entry = deps.entryOf(row.id, group.key)
        if (entry === undefined) continue
        const own = isOwn(entry)
        const provider = entry.builtIn ? BUILTIN_ROW_PROVIDERS[entry.id] : entry.principal
        const code = codeOf(entry)
        if (!own && (provider === undefined || parsePrincipal(provider)?.kind !== 'integration' || code === undefined)) {
          said(`[verifier] the name resolver ${entry.id} is left out of the groups the verifier host is told of: it is not an installed resolver that provides a names code`)
          continue
        }
        const handle = handleOf(entry.id, group.key)
        if (!own && !map.has(handle) && provider !== undefined && code !== undefined && row.state === 'on') map.set(handle, { provider, namespace: group.key, code })
        if (!own) names.add(integrationSourceName(entry.name))
        list.push({
          namespace: group.key,
          handle,
          name: integrationSourceName(entry.name),
          reaches: entryUses(entry).length > 0,
          state: row.state,
          ...(code === undefined ? {} : { code }),
          ...(own ? { own: true as const } : {})
        })
      }
    }
    return { list, map, names }
  }

  function keep (found: ReturnType<typeof read>): void {
    handed = found.list
    shown = new Set(found.names)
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
    names: () => shown
  }
}

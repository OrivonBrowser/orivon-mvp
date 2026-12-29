// The rows of the groups of name resolvers, as the verifier host is told of them: every group in the person's order, each row an installed resolver, the host's
// own (Orivon's name service) or the built-in engine, with its state. A row of a group is never left out: one main cannot map to a provider that answers a names code is
// sent as a row that fails when asked, in its place. The host never learns a provider's id: it is handed a short handle for each resolver, and main maps a handle
// back only for the list it last sent (`code-call-answerer.ts`), and only for a row that is on.

import { createHash } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { entryUses } from '../../integrations/dependency-graph.js'
import { neededUses } from '../../integrations/needed-uses.js'
import { opensConnection } from '../integrations/reach-tables.js'
import type { Carried } from './resolver-rows.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { NameGroup } from '../../protocols/name-router.js'
import type { NameOutcome } from '../../protocols/name-outcome.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { spellHost } from '../../protocols/verifier-host/host-spelling.js'
import { MAX_NAME_RESOLVERS } from '../../protocols/verifier-host/protocol.js'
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
  /** A test build only: whether the suite named this registry row as the one the fixture names stand in for. Absent in every other build and for a suite that names none. */
  readonly standsIn?: (id: string) => boolean
  /** Whether the registry row is of a package the build itself carries (the build's own list pairs its origin with a package: `isListedOrigin`). Absent: none is. */
  readonly carried?: (entry: IntegrationEntry) => boolean
  /** The ids of the providers that answer the module code `code` now, in the person's order: what a resolver's reads go through when its declaration uses the code. Absent: none do. */
  readonly providersOf?: (code: string) => readonly string[]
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
  /** The registry changed: the host is told when the list is not the one it holds, or when the providers the listed resolvers read through (the codes their declarations use) are not the ones it was told under, so a walk or a mount made under the old order is dropped. */
  readonly changed: () => void
  /** The provider, namespace and code behind a handle of the list last handed out. */
  readonly routeOf: (handle: string) => NamesRoute | undefined
  /** The row behind a handle of the list last handed out, whatever its state: the row a mount says chose its records. Undefined for a handle that list does not hold. */
  readonly rowOf: (handle: string) => NameRow | undefined
  /** What the build carries of the row behind a handle of the list last handed out (`Carried`): false for a handle that list does not hold, and for any installed resolver. */
  readonly carried: (handle: string) => Carried
  /** The row of the registry, as the person's groups hold it now, whose id is `id` (what a pin records of the resolver that said a name), with what the build carries of it (`Carried`); undefined when none does: read from the registry at each call, so it answers before the host has been handed a list. */
  readonly heldRow: (id: string) => (NameRow & { readonly carried: Carried }) | undefined
  /** The names the resolvers of the list last handed out are shown under: the only ones a record may be credited to. */
  readonly names: () => ReadonlySet<string>
  /** Whether a namespace has a group of its own in the list last handed out: a name of one is never the row of `*`'s to answer. */
  readonly hasGroup: (namespace: string) => boolean
  /** Whether the outcome the host gave for `host` is one the list last handed out allows (`outcomeFits`). */
  readonly admits: (host: string, outcome: NameOutcome) => boolean
  /** Whether a name resolver stands for `name`'s group as the groups hold it now: a row of the group the router decides the name by (the group of its domain, or of `*` when its domain has none) that is on, can be asked, has a provider for every code its declaration needs (`uses` that are not optional), and sits above the engine row. A row whose reads nothing can answer stands for no name, so an address that works is never replaced by one that cannot load. Read from the registry at each call, so it answers before the host has been handed a list. */
  readonly serves: (name: string) => boolean
  /** The resolver `serves` finds for `name`: its principal and the codes its declaration uses. Undefined when none stands for the name. */
  readonly firstFor: (name: string) => { readonly provider: string | undefined, readonly uses: readonly string[], readonly every?: true } | undefined
}

// 124 bits of the digest (all `NAME_HANDLE_PATTERN` has room for): the handle alone credits and rates an answer, and the id it is made of is the publisher's to choose.
const handleOf = (id: string, namespace: string): string => `r${createHash('sha256').update(`${id}\n${namespace}`).digest('hex').slice(0, 31)}`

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
  let entriesOf: ReadonlyMap<string, IntegrationEntry> = new Map()
  let through = ''

  interface Read {
    readonly list: readonly NameChainEntry[]
    readonly map: ReadonlyMap<string, NamesRoute>
    readonly names: ReadonlySet<string>
    readonly rows: ReadonlyMap<string, NameRow>
    readonly entries: ReadonlyMap<string, IntegrationEntry>
    /** Which providers answer the codes the listed resolvers' declarations use, in order; empty when none uses a code. */
    readonly through: string
  }

  /** The providers of every code a listed resolver uses, as one string: it differs when one moves, turns off, is removed or is added. */
  function throughOf (entries: ReadonlyMap<string, IntegrationEntry>): string {
    if (deps.providersOf === undefined) return ''
    const codes = new Set<string>()
    for (const entry of entries.values()) for (const use of entryUses(entry)) { const code = moduleCodeOf(use.code); if (code !== undefined) codes.add(code) }
    return codes.size === 0 ? '' : JSON.stringify([...codes].sort().map((code) => [code, deps.providersOf?.(code) ?? []]))
  }

  /** Whether a provider answers every code the row's declaration needs now: a row that uses no code, or only optional ones, always does. */
  function answersItsUses (entry: IntegrationEntry | undefined): boolean {
    if (entry === undefined) return false
    return neededUses(entryUses(entry), (code) => {
      const module = moduleCodeOf(code)
      return module !== undefined && (deps.providersOf?.(module).length ?? 0) > 0
    }).unmet === undefined
  }

  function read (): Read {
    const map = new Map<string, NamesRoute>()
    const names = new Set<string>()
    const rows = new Map<string, NameRow>()
    const entries = new Map<string, IntegrationEntry>()
    const list: NameChainEntry[] = []
    for (const group of deps.groups()) {
      for (const row of group.rows) {
        if (list.length >= MAX_NAME_RESOLVERS) {
          said('[verifier] more name resolvers than the verifier host is told of; the last are not asked')
          return { list, map, names, rows, entries, through: throughOf(entries) }
        }
        if (row.kind === 'engine') {
          list.push({ namespace: group.key, kind: 'engine', state: row.closed !== undefined || row.state === 'off' ? 'off' : 'on', ...(row.closed === undefined ? {} : { closed: row.closed, ...row.waits === true ? { waits: true as const } : {} }) })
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
        entries.set(handle, entry)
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
          ...(deps.standsIn?.(entry.id) === true ? { standIn: true as const } : {})
        })
      }
    }
    return { list, map, names, rows, entries, through: throughOf(entries) }
  }

  function keep (found: Read): void {
    handed = found.list
    through = found.through
    shown = new Set(found.names)
    named = found.rows
    entriesOf = found.entries
    behind.clear()
    for (const [handle, route] of found.map) behind.set(handle, route)
  }

  // Read at each call, never kept: the build's list of packages may be filled after the row was handed out.
  const carriedAs = (entry: IntegrationEntry | undefined): Carried => entry === undefined || deps.carried?.(entry) !== true ? false : opensConnection(entry) ? 'own-word' : true
  const carried = (handle: string): Carried => carriedAs(entriesOf.get(handle))

  /** The row of the list, as the groups hold it now, that stands for `name`: see `NameResolvers.serves`. */
  function standingFor (name: string): IntegrationEntry | undefined {
    const spelled = spellHost(name)
    if (spelled.kind !== 'name') return undefined
    const { list, entries } = read()
    const namespace = list.some((entry) => entry.namespace === spelled.namespace) ? spelled.namespace : '*'
    for (const entry of list) {
      if (entry.namespace !== namespace) continue
      if ('kind' in entry) { if (entry.state !== 'off') return undefined; continue }
      const row = entries.get(entry.handle)
      if (entry.unaskable !== true && (entry.state === undefined || entry.state === 'on') && answersItsUses(row)) return row
    }
    return undefined
  }

  return {
    entries () {
      const found = read()
      keep(found)
      return found.list
    },
    changed () {
      const found = read()
      if (JSON.stringify(found.list) === JSON.stringify(handed ?? []) && found.through === through) return
      keep(found)
      deps.send(found.list)
    },
    routeOf: (handle) => behind.get(handle),
    rowOf: (handle) => named.get(handle),
    carried,
    heldRow: (id) => {
      const now = read()
      for (const [handle, row] of now.rows) {
        if (row.row !== id) continue
        return { ...row, carried: carriedAs(now.entries.get(handle)) }
      }
      return undefined
    },
    names: () => shown,
    hasGroup: (namespace) => (handed ?? []).some((entry) => entry.namespace === namespace),
    admits: (host, outcome) => outcomeFits(host, outcome, handed ?? []),
    serves: (name) => standingFor(name) !== undefined,
    firstFor (name) {
      const entry = standingFor(name)
      if (entry === undefined) return undefined
      const spelled = spellHost(name)
      const every = spelled.kind === 'name' && !read().list.some((each) => each.namespace === spelled.namespace)
      return { provider: providerOf(entry), uses: entryUses(entry).map((use) => use.code), ...(every && { every }) }
    }
  }
}

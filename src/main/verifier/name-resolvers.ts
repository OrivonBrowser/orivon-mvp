// The installed name resolvers that answer a name, as the verifier host is told of them: the standards' own order for `NAMES_0_1` (the rows that
// are on, in the person's order), each row of an integration once for each namespace it serves. The host never learns a provider's id: it is
// handed a short handle for each, and main maps a handle back only for the list it last sent (`names-call-answerer.ts`).

import { createHash } from 'node:crypto'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { integrationSourceName } from '../../protocols/resolution/records.js'
import { MAX_NAME_RESOLVERS } from '../../protocols/verifier-host/protocol.js'
import type { NameResolverEntry, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { ProviderTable } from '../standards/standard-router.js'
import type { StandardsService } from '../standards/standards-service.js'
import { createNamesCallAnswerer } from './names-call-answerer.js'
import type { NamesCallAnswerer, NamesRoute } from './names-call-answerer.js'

const MODULE_CODE = 'NAMES_0_1'

export interface NameResolversDeps {
  /** The standards' provider table; undefined until the standards exist. */
  readonly providers: () => Pick<ProviderTable, 'providersFor'> | undefined
  /** Whether the provider's declaration uses other codes, which leave by routes that are not a tunnel's. */
  readonly reaches: (providerId: string) => boolean
  /** Tells the running host the new list; says nothing when none runs, whose next start is given the list in its config. */
  readonly send: (resolvers: readonly NameResolverEntry[]) => void
  readonly log?: (message: string) => void
}

export interface NameResolvers {
  /** The list a host started now is given. */
  readonly entries: () => readonly NameResolverEntry[]
  /** The registry changed: the host is told when the list is not the one it holds. */
  readonly changed: () => void
  /** The provider and namespace behind a handle of the list last handed out. */
  readonly routeOf: (handle: string) => NamesRoute | undefined
  /** The names the resolvers of the list last handed out are shown under: the only ones a record may be credited to. */
  readonly names: () => ReadonlySet<string>
}

const handleOf = (id: string, namespace: string): string => `r${createHash('sha256').update(`${id}\n${namespace}`).digest('hex').slice(0, 12)}`

export function createNameResolvers (deps: NameResolversDeps): NameResolvers {
  const log = deps.log ?? ((message) => { console.warn(message) })
  let handed: readonly NameResolverEntry[] | undefined
  const behind = new Map<string, NamesRoute>()

  function read (): { readonly list: readonly NameResolverEntry[], readonly map: ReadonlyMap<string, NamesRoute> } {
    const map = new Map<string, NamesRoute>()
    const list: NameResolverEntry[] = []
    for (const provider of deps.providers()?.providersFor(MODULE_CODE) ?? []) {
      if (parsePrincipal(provider.id)?.kind !== 'integration') continue
      for (const namespace of provider.keys ?? []) {
        const handle = handleOf(provider.id, namespace)
        if (map.has(handle)) continue
        if (list.length >= MAX_NAME_RESOLVERS) {
          log('[verifier] more name resolvers than the verifier host is told of; the last are not asked')
          return { list, map }
        }
        map.set(handle, { provider: provider.id, namespace })
        list.push({ namespace, handle, name: integrationSourceName(provider.name), reaches: deps.reaches(provider.id) })
      }
    }
    return { list, map }
  }

  function keep (found: ReturnType<typeof read>): void {
    handed = found.list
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
    names: () => new Set((handed ?? []).map((entry) => entry.name))
  }
}

/** The resolvers and the answerer of the host's calls to them, over the standards as they exist when asked. `send` reaches the host, and says nothing when none runs. */
export function createNameResolverService (deps: { readonly standardsOf: () => StandardsService | undefined, readonly reaches: (providerId: string) => boolean, readonly send: (message: ToHost) => void }): { readonly resolvers: NameResolvers, readonly calls: NamesCallAnswerer } {
  const resolvers = createNameResolvers({ providers: () => deps.standardsOf()?.providers, reaches: deps.reaches, send: (list) => { deps.send({ type: 'name-resolvers', resolvers: list }) } })
  return { resolvers, calls: createNamesCallAnswerer({ router: () => deps.standardsOf()?.router, routeOf: resolvers.routeOf, reply: deps.send }) }
}

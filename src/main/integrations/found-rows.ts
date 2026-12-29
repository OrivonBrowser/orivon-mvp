// The groups of Name resolution for the domains found for a proxy or a tunnel integration (`../../protocols/found-domains.ts`): each domain no
// registry group holds becomes a group of its own, headed as any namespace group, with one row, the engine row, that says who looks its names up.
// Pure over the list the registry made and the record; the page decides nothing about which domain is found.
import { listedName } from '../../integrations/claimed-schemes.js'
import { ENGINE_NAME, OTHER_NAMES_KEY } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { foundRowId } from '../../protocols/found-domains.js'
import type { FoundCarrier, FoundDomain } from '../../protocols/found-domains.js'
import { headingFor } from './page-rows.js'
import type { PageFoundCarrier, PageGroup, PageList, PageRow } from './page-rows.js'

function carrierOf (carrier: FoundCarrier, entries: readonly IntegrationEntry[]): PageFoundCarrier {
  if (carrier.kind === 'socks5') return { kind: 'proxy' }
  const tunnel = entries.find((row) => row.type === 'tunnel' && !row.builtIn && row.principal === carrier.principal)
  return tunnel === undefined ? { kind: 'integration' } : { kind: 'integration', name: listedName(tunnel, entries) }
}

/** The group of a found domain. It has one row and nothing to place, so it is additive: no grip, no way back to a built-in. */
function groupOf (domain: string): PageGroup {
  return { type: 'name-resolution', key: domain, kind: 'additive', keepsDefault: false, heading: headingFor('name-resolution', domain, []), empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' }
}

function rowOf (found: FoundDomain, entries: readonly IntegrationEntry[]): PageRow {
  return {
    id: foundRowId(found.domain),
    key: found.domain,
    type: 'name-resolution',
    name: ENGINE_NAME,
    builtIn: true,
    engine: true,
    state: found.state,
    order: 0,
    isDefault: false,
    health: { status: found.state === 'on' ? 'working' : 'off' },
    privateWindows: true,
    found: { carrier: carrierOf(found.carrier, entries) }
  }
}

/**
 * `list` with a group for each of `found` that no group of the registry holds, in the order the domains were found, after the other namespaces' groups and
 * before 'Every other name'. A domain a name resolver claims has a group already (the record forgets it), and none is made twice.
 */
export function withFoundDomains (list: PageList, found: readonly FoundDomain[], entries: readonly IntegrationEntry[]): PageList {
  const held = new Set(list.groups.filter((group) => group.type === 'name-resolution').map((group) => group.key))
  const fresh = found.filter((record, at) => !held.has(record.domain) && found.findIndex((other) => other.domain === record.domain) === at)
  if (fresh.length === 0) return list
  const groups = [...list.groups]
  const before = groups.findIndex((group) => group.type === 'name-resolution' && group.key === OTHER_NAMES_KEY)
  const lastNames = groups.reduce((last, group, at) => group.type === 'name-resolution' ? at : last, -1)
  groups.splice(before !== -1 ? before : lastNames !== -1 ? lastNames + 1 : groups.length, 0, ...fresh.map((record) => groupOf(record.domain)))
  return { ...list, groups, rows: [...list.rows, ...fresh.map((record) => rowOf(record, entries))] }
}

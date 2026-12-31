// Feeds the name router (`../../protocols/name-router.ts`) from the registry of integrations: the rows of type `name-resolution`, grouped by
// namespace and in the person's order, built-in rows among them as any row, and the engine row of each group as the row of the other kind. A domain found for a
// proxy (`../route/tunnel-domains-service.ts`) that no group of the registry names is a group of its own, holding the engine row alone. A namespace a resolver the build
// lists and does not hold as added (`pending-resolvers.ts`) is closed: its engine row is off and says why (`NameRow.closed`), so a name under it opens nowhere and never reaches DNS, before the
// resolver is added or after it is given up, unless the person placed the engine row above the resolver's row. While a resolver is being added the row also says so (`NameRow.waits`), and a name under it
// waits for the install in the verifier host instead of being refused. A group of its own holds that row when no group of the registry names the namespace; when
// one does (another resolver for it was added), that group's own engine row is the closed one, so a second resolver, on or off, never hands the names it does not hold to DNS. The router is the one place that
// says which path a host takes.

import type { Principal } from '../../broker/policy/principal.js'
import { isEngineRow } from '../../integrations/registry-model.js'
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import { entryProvides, entryUses } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { setNameRouterReader } from '../diagnostics/name-router-hook.js'
import { foundRowId } from '../../protocols/found-domains.js'
import type { FoundDomain } from '../../protocols/found-domains.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'
import type { LiveNameForm, NameForms } from '../../protocols/name-forms.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NameGroup, NameRouter, NameRow, NameRowState } from '../../protocols/name-router.js'
import { routableResolverRow } from '../integrations/registry-store.js'
import type { ClaimSource } from './claim-source.js'
import { pendingRowId } from './pending-resolvers.js'
import type { PendingPacket } from './pending-resolvers.js'
import { MAX_CLOSED_WHY } from '../../protocols/closed-namespace.js'
import { mayAnswerAddress } from './name-row-code.js'
import { claimAddressesFrom } from './scheme-claims.js'
import type { RevocationOf } from '../integrations/registry-store.js'

/** What the feed reads of the registry. */
export interface NameRouterSource {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  /** The integrations that wait for the person to accept their publisher: the registry reads their rows as off, which would hide that they end the chain. */
  readonly grants: { readonly stopped: () => ReadonlySet<Principal> }
  readonly onChange: (listener: () => void) => () => void
}

/** What the feed reads of the resolvers not added (`PendingResolvers`). */
export interface PendingSource {
  readonly packets: () => readonly PendingPacket[]
  readonly onChange: (listener: () => void) => () => void
}

/** What the feed reads of the record of found domains. */
export interface FoundSource {
  readonly list: () => readonly FoundDomain[]
  readonly onChange: (listener: () => void) => () => void
}

/** Why the router leaves the row out, or undefined when it takes part. A row is judged by `routableResolverRow`, a built-in's by its namespace alone. */
function refusalOf (entry: IntegrationEntry): string | undefined {
  const verdict = routableResolverRow(entry, () => undefined)
  return verdict.routable ? undefined : verdict.why ?? 'it is not a name resolver'
}

/**
 * How a row takes part: revoked and stopped rows end the chain on a page of their own, an off row is skipped, and an asking row is asked like one
 * that is on. A row both off and stopped reads as stopped, so that a name never falls through an integration the person has not accepted.
 */
function stateOf (entry: IntegrationEntry, source: NameRouterSource): NameRowState {
  if (source.revocationOf(entry) !== undefined) return 'revoked'
  if (entry.principal !== undefined && source.grants.stopped().has(entry.principal)) return 'stopped'
  return entry.state === 'off' ? 'off' : 'on'
}

/** Whether the row is known to be unable to answer with an address; a row that cannot be read for it is not, so an address answer is attributed to it rather than to no one. */
function cannotAnswerAddress (entry: IntegrationEntry): boolean {
  try {
    return !mayAnswerAddress(entry)
  } catch {
    return false
  }
}

const idOf = (entry: IntegrationEntry): unknown => {
  try {
    return entry.id
  } catch {
    return 'an unreadable row'
  }
}

/** The reason a namespace's engine row gives for being closed: the reasons of the resolvers it waits for, each once, cut to what a page line takes. */
function closedWhyOf (packets: readonly PendingPacket[]): string {
  const why = [...new Set(packets.map(({ reason }) => reason).filter((reason) => reason !== ''))].join('; ')
  return (why === '' ? 'it has not been added' : why).slice(0, MAX_CLOSED_WHY)
}

/** Whether the person placed the engine row above the resolvers' rows of a closed namespace, which opens it to the engine path. */
const placedFirst = (packets: readonly PendingPacket[]): boolean => packets.some(({ engineFirst }) => engineFirst === true)

/** What a closed engine row says of waiting: a name under the namespace waits while any resolver for it is being added. One refused, given up, unreadable or private says nothing, so a name under it is refused at once. */
const waitsFor = (packets: readonly PendingPacket[]): { readonly waits?: true } => packets.some(({ state }) => state === 'installing') ? { waits: true } : {}

/** The engine row of a closed namespace no registry group names: off and saying why, or on and saying nothing once the person placed it above the resolvers' rows. */
function closedEngineRow (namespace: string, packets: readonly PendingPacket[]): NameRow {
  const id = pendingRowId(namespace)
  return placedFirst(packets) ? { kind: 'engine', id, state: 'on' } : { kind: 'engine', id, state: 'off', closed: closedWhyOf(packets), ...waitsFor(packets) }
}

/** The ids of the rows that provide a code `resolver` uses, or one that those use, and so on. */
function readsOf (resolver: IntegrationEntry, entries: readonly IntegrationEntry[]): readonly string[] {
  const read = new Set<string>()
  const wanted = [resolver]
  for (let next = wanted.pop(); next !== undefined; next = wanted.pop()) {
    for (const { code } of entryUses(next)) {
      for (const entry of entries) {
        if (entry.id === resolver.id || read.has(entry.id) || !entryProvides(entry).some((provided) => satisfiesCode(provided, code))) continue
        read.add(entry.id)
        wanted.push(entry)
      }
    }
  }
  return [...read]
}

/** What a resolver's row reads through, as a field of its row; a row whose declaration cannot be read for it reads through nothing. */
function readsField (entry: IntegrationEntry, entries: readonly IntegrationEntry[]): { readonly reads?: readonly string[] } {
  try {
    const reads = readsOf(entry, entries)
    return reads.length === 0 ? {} : { reads }
  } catch {
    return {}
  }
}

/**
 * The groups of the name resolvers in `source`, the engine row of each group a namespace in `pending` is closed in closed (unless the person placed it first), a closed group for each namespace in `pending` that no group of the registry names, and a group of its own for each domain in `found` that no group of the registry names: the engine row alone, on the engine
 * path, whatever a group of `*` puts above the engine (a name under it is the engine's to look up, on the route the tab is on); off, the engine row alone is the group that
 * answers nothing, so a name under it opens nowhere. A row the router cannot take, or that cannot be read, is left out and said once in `log`
 * (`told` remembers what was said, so a registry that changes often does not repeat a line); it never keeps the others from the router.
 */
export function nameGroupsOf (source: NameRouterSource, told: Set<string>, log: (message: string) => void, found: readonly FoundDomain[] = [], pending: readonly PendingPacket[] = []): NameGroup[] {
  const said = (id: unknown, why: string): void => {
    const line = `[name-router] the row ${String(id)} is left out of the table: ${why}`
    if (told.has(line)) return
    told.add(line)
    log(line)
  }
  const keyed = new Map<string, Array<{ readonly order: number, readonly row: NameRow }>>()
  const entries = source.entries()
  for (const entry of entries) {
    try {
      if (entry.type !== 'name-resolution') continue
      const refused = refusalOf(entry)
      if (refused !== undefined) {
        said(entry.id, refused)
        continue
      }
      const rows = keyed.get(entry.key) ?? []
      const engine = isEngineRow(entry)
      rows.push({ order: entry.order, row: { kind: engine ? 'engine' : 'integration', id: entry.id, state: stateOf(entry, source), ...(engine || !cannotAnswerAddress(entry) ? {} : { noAddress: true as const }), ...(engine ? {} : readsField(entry, entries)) } })
      keyed.set(entry.key, rows)
    } catch (error) {
      said(idOf(entry), `it could not be read (${error instanceof Error ? error.message : String(error)})`)
    }
  }
  const named = new Set([...keyed.keys()].map((key) => key.toLowerCase()))
  const listed = [...new Set(pending.map(({ namespace }) => namespace))].filter((namespace) => namespace !== '*')
  const closed = listed.filter((namespace) => !named.has(namespace))
  // A namespace a registry group names (a second resolver for it) is as closed as one nothing names: only the engine row's own state is changed, so the resolver's row keeps its place and its switch.
  const closedIn = (key: string): readonly PendingPacket[] | undefined => {
    const packets = pending.filter((packet) => packet.namespace === key.toLowerCase())
    return listed.includes(key.toLowerCase()) && !placedFirst(packets) ? packets : undefined
  }
  const shut = (key: string, row: NameRow): NameRow => {
    const packets = row.kind === 'engine' ? closedIn(key) : undefined
    return packets === undefined ? row : { ...row, state: 'off', closed: closedWhyOf(packets), ...waitsFor(packets) }
  }
  return [
    ...[...keyed].map(([key, rows]) => ({ key, rows: rows.sort((a, b) => a.order - b.order).map(({ row }) => shut(key, row)) })),
    ...closed.map((namespace): NameGroup => ({ key: namespace, rows: [closedEngineRow(namespace, pending.filter((packet) => packet.namespace === namespace))] })),
    ...found.filter((entry) => !named.has(entry.domain) && !closed.includes(entry.domain)).map((entry): NameGroup => ({ key: entry.domain, rows: [{ kind: 'engine', id: foundRowId(entry.domain), state: entry.state }] }))
  ]
}

/** The forms of names in force, and word of each change of them. */
export interface FormSource {
  readonly list: () => readonly LiveNameForm[]
  readonly onChange: (listener: () => void) => () => void
}

const formListeners = new Set<() => void>()

/** The browser's table of the forms of names as main fills it: the verifier host is told of each change. */
export const FED_NAME_FORMS: FormSource & Pick<NameForms, 'set'> = {
  list: () => NAME_FORMS.all(),
  set: (forms) => {
    NAME_FORMS.set(forms)
    for (const listener of [...formListeners]) listener()
  },
  onChange: (listener) => {
    formListeners.add(listener)
    return () => { formListeners.delete(listener) }
  }
}

/**
 * The forms of the names of the resolvers in force: of each row the router takes that is on, the form for the row's own namespace, while `router` puts that namespace on the
 * integration path. The namespaces come in the registry's order, and the rows of one in the person's, so where two write one namespace the person's first says how.
 */
export function nameFormsOf (source: NameRouterSource, router: Pick<NameRouter, 'pathOf'>): LiveNameForm[] {
  const forms = new Map<string, Array<{ readonly order: number, readonly form: LiveNameForm }>>()
  for (const entry of source.entries()) {
    try {
      if (entry.type !== 'name-resolution' || entry.declaration?.type !== 'name-resolution') continue
      const form = entry.declaration.writtenAs?.find(({ namespace }) => namespace === entry.key)
      if (form === undefined || refusalOf(entry) !== undefined || stateOf(entry, source) !== 'on' || router.pathOf(`name${entry.key}`) !== 'integration') continue
      const rows = forms.get(entry.key) ?? []
      rows.push({ order: entry.order, form: { ...form, row: entry.id, by: entry.name } })
      forms.set(entry.key, rows)
    } catch {
      // A row that cannot be read is left out, and `nameGroupsOf` says so.
    }
  }
  return [...forms.values()].flatMap((rows) => rows.sort((a, b) => a.order - b.order).map(({ form }) => form))
}

/** Feeds `table` now and at every change of the registry or of the paths of `router`, which is fed before it. Returns how to stop. */
export function followNameForms (source: NameRouterSource, router: Pick<NameRouter, 'pathOf' | 'onChange'>, table: Pick<NameForms, 'set'> = FED_NAME_FORMS): () => void {
  const feed = (): void => { table.set(nameFormsOf(source, router)) }
  feed()
  const stops = [source.onChange(feed), router.onChange(feed)]
  return () => { for (const stop of stops) stop() }
}

/** Feeds `router` now and at every change of the registry or of the record of found domains. Returns how to stop. */
export function followNameRouter (source: NameRouterSource, router: Pick<NameRouter, 'setGroups'>, log: (message: string) => void, found?: FoundSource, pending?: PendingSource): () => void {
  const told = new Set<string>()
  const feed = (): void => { router.setGroups(nameGroupsOf(source, told, log, found?.list(), pending?.packets())) }
  feed()
  const stops = [source.onChange(feed), ...found === undefined ? [] : [found.onChange(feed)], ...pending === undefined ? [] : [pending.onChange(feed)]]
  return () => { for (const stop of stops) stop() }
}

/** The registry of integrations exists: the browser's name router follows it, and the record of found domains when there is one, from now on, and a bug report reads the router's table. */
export function feedNameRouterFrom (source: NameRouterSource, found?: FoundSource, pending?: PendingSource): void {
  setNameRouterReader(() => NAME_ROUTER.snapshot())
  followNameRouter(source, NAME_ROUTER, (message) => { console.warn(message) }, found, pending)
  followNameForms(source, NAME_ROUTER)
}

/** The one call main makes for names and schemes: the registry feeds the namespaces and the address schemes the verifier claims, and the live router with the domains found for a proxy. */
export function followNamesFrom (source: ClaimSource & NameRouterSource, found?: FoundSource, pending?: PendingSource): void {
  claimAddressesFrom(source)
  feedNameRouterFrom(source, found, pending)
}

// The address schemes protocol integrations claim, kept in the address table while the browser runs, and the claims the verifier host is
// told. A scheme is claimed while a protocol row of it is on and not revoked in a registry this process runs; with none on, it is unknown to
// the browser again. Chromium never sees a scheme (every address is served under one suffix on the integration path), so a scheme needs no restart.

import { createHash } from 'node:crypto'
import { claimedRows, claimedSchemes, idleRows, offeringSite } from '../../integrations/claimed-schemes.js'
import type { ClaimedRow, ClaimedScheme } from '../../integrations/claimed-schemes.js'
import type { ProtocolScopes } from '../../integrations/protocol-scopes.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { CallRow } from '../../contracts/index.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { ADDRESSES } from '../../protocols/address.js'
import { modeWithSay } from '../../protocols/resolution/load-order.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import type { ProtocolSchemesMessage } from '../../protocols/verifier-host/protocol.js'
import { integrationIdOf } from '../../trust/integration-subject.js'
import { reachesNode, rowReachesNode } from '../integrations/declared-sockets.js'
import { identityOfEntry } from '../integrations/integration-verdicts.js'
import type { ChosenRow } from './chosen-for-call.js'
import type { ClaimSource } from './claim-source.js'
import { protocolScopes } from './protocol-scopes-store.js'

/** The scopes a claim reads: the live scopes' claims, and when they change. */
export type ScopeClaims = Pick<ProtocolScopes, 'claims' | 'onChange'>

/** The row of the registry a handle stands for, and the scheme it was made for. */
export interface SchemeRoute {
  readonly row: string
  readonly scheme: string
}

export interface SchemeClaimFollowing {
  /** Stops following the registries. */
  readonly stop: () => void
  /** The row and scheme behind a handle of the claims last made; undefined for any other. */
  readonly rowOf: (handle: string) => SchemeRoute | undefined
}

/**
 * A handle for a row, the scheme it serves, the code it runs and the reach it holds, which the host hands back to name it: lower case letters and digits, and
 * nothing of the row's id. The code is what a provider judges the row by (`identityOfEntry`), so a version of a row that runs other files is another handle: what
 * the older version served, and a tag it gave, name nothing once it is replaced. A row nothing pins has no code to name. A row that reaches something is named with
 * that reach too, so a change of it is another handle.
 * It keeps 124 bits of the digest (all the host's pattern has room for): the handle alone says which integration served a page, and all it is made of is the publisher's to choose.
 */
const handleOf = (row: string, scheme: string, code: string | undefined, reach = 'none'): string => {
  const named = `${row}\n${scheme}\n${code ?? ''}`
  return `p${createHash('sha256').update(reach === 'none' ? named : `${named}\n${reach}`).digest('hex').slice(0, 31)}`
}

/** The handle of the claim `found` is, in the registry `source` reads. */
function handleFor (source: ClaimSource, entries: readonly IntegrationEntry[], found: Pick<ClaimedScheme, 'row' | 'scheme'>): string {
  const entry = entries.find((each) => each.id === found.row && each.key === found.scheme)
  if (entry === undefined) return handleOf(found.row, found.scheme, undefined)
  const identity = identityOfEntry(entry, (principal) => source.grants?.get(principal))
  return handleOf(found.row, found.scheme, identity === undefined ? undefined : integrationIdOf(identity), source.reachOf?.(entry) ?? 'none')
}

/** The handle of each claim the protocol `reader` is in the registry `source` reads, one for each scheme it serves: a handle names its scheme, so a claim of any of them is told by its own. */
function claimsOfReader (source: ClaimSource, entries: readonly IntegrationEntry[], reader: IntegrationEntry): string[] {
  return [...new Set(entries.filter((each) => each.type === 'protocol' && each.id === reader.id).map((each) => handleFor(source, entries, { row: each.id, scheme: each.key })))]
}

/** The handle of a row a protocol brought, in the registry `source` reads: it names the row, the scheme it asks about, and the code and reach of the protocol that reads it. */
function rowHandleFor (source: ClaimSource, entries: readonly IntegrationEntry[], found: ClaimedRow): string {
  const identity = identityOfEntry(found.reader, (principal) => source.grants?.get(principal))
  return handleOf(found.row, found.scheme, identity === undefined ? undefined : integrationIdOf(identity), source.reachOf?.(found.reader) ?? 'none')
}

/**
 * The rows protocols of the registry `source` reads brought, as the host is told of them: each read by the protocol that declared it, and those whose protocol is not
 * read now marked `idle`, so that a name whose record one would load is told no integration is on for it, and not that its content is a kind this build cannot load.
 */
export function rowSourcesOf (source: ClaimSource): SchemeRowSource[] {
  const entries = source.entries()
  const told = (found: ClaimedRow): SchemeRowSource => ({
    row: found.row,
    record: found.record,
    scheme: found.scheme,
    handle: rowHandleFor(source, entries, found),
    // The claims of the integration that reads the row, one handle for each scheme it serves, which the host compares with a scheme's claim to know whose rows are the claimant's: the row is filed under the first scheme, and a claim of another of its schemes is as much its own.
    claims: claimsOfReader(source, entries, found.reader),
    // A row another integration brought is shown under that integration's name and site: its server is the one the person chose, and the reader only reads it.
    name: found.endpoint?.name ?? found.reader.name,
    ...(found.endpoint === undefined ? (offeringSite(found.reader) === undefined ? {} : { site: offeringSite(found.reader) as string }) : (found.endpoint.site === undefined ? {} : { site: found.endpoint.site })),
    // Decided per row: a row of a declaration that reaches a node reaches it unless the row says it reads only the network. A row another integration brought reads only the server it declared.
    ...(rowReachesNode(found) ? { reachesNode: true as const } : {}),
    // Marked, so what counts the reader's own rows (a network-only one is "public gateways") leaves a server's row out: it reaches only the server its integration declared.
    ...(found.endpoint === undefined ? {} : { endpoint: true as const }),
    // A protocol that names the type of a row as the identity its addresses stand for hashes the content of records of that type itself; a row another integration brought is read for that server alone and says nothing of it.
    ...(found.reader.declaration?.type === 'protocol' && found.endpoint === undefined && found.reader.declaration.identity === found.record ? { checksIdentity: true as const } : {}),
    ...(found.words === undefined ? {} : { words: found.words })
  })
  return [...claimedRows(entries, source.revocationOf).map(told), ...idleRows(entries, source.revocationOf).map((found) => ({ ...told(found), idle: true as const }))]
}

/**
 * Claims, now and at every change of any of the registries, the schemes their protocol rows serve: the union of them all, the first
 * registry settling a scheme that two claim, and a scheme a live scope serves only while no registry claims it: an integration the person added
 * answers for the whole browser. Says in the log what the address table left out. Returns how to stop following.
 */
export function followSchemeClaims (sources: readonly ClaimSource[], addresses: Pick<ProtocolAddresses, 'claimSchemes'>, log: (message: string) => void, scopes?: ScopeClaims): SchemeClaimFollowing {
  let routes = new Map<string, SchemeRoute>()
  const claim = (): void => {
    const next = new Map<string, SchemeRoute>()
    const claims: SchemeClaim[] = []
    const seen = new Set<string>()
    for (const source of sources) {
      const entries = source.entries()
      for (const found of claimedSchemes(entries, source.revocationOf)) {
        if (seen.has(found.scheme)) continue
        seen.add(found.scheme)
        const handle = handleFor(source, entries, found)
        next.set(handle, { row: found.row, scheme: found.scheme })
        const declaration = entries.find((each) => each.id === found.row && each.key === found.scheme)?.declaration
        claims.push({ scheme: found.scheme, followsNames: found.followsNames, ...(found.loadingScreen === undefined ? {} : { loadingScreen: found.loadingScreen }), ...(found.identity === undefined ? {} : { identity: found.identity }), ...(declaration !== undefined && reachesNode(declaration) ? { reachesNode: true as const } : {}), by: { row: handle, name: found.name, ...(found.site === undefined ? {} : { site: found.site }) } })
      }
    }
    for (const scoped of scopes?.claims() ?? []) {
      if (seen.has(scoped.scheme)) continue
      seen.add(scoped.scheme)
      claims.push(scoped)
    }
    routes = next
    addresses.claimSchemes(claims, (why) => { log(`[integrations] a claimed address scheme was left out: ${why}`) })
  }
  claim()
  const stops = [...sources.flatMap((source) => [source.onChange(claim), ...(source.grants === undefined ? [] : [source.grants.onChange(claim)])]), ...(scopes === undefined ? [] : [scopes.onChange(claim)])]
  return { stop: () => { for (const stop of stops) stop() }, rowOf: (handle) => routes.get(handle) }
}

/** Claims the schemes of the registries of integrations in the browser's address table, now and at every change. */
export function claimSchemesFrom (sources: readonly ClaimSource[]): SchemeClaimFollowing {
  return followSchemeClaims(sources, ADDRESSES, (message) => { console.warn(message) }, protocolScopes)
}

/**
 * The registry of integrations exists: the schemes its protocols serve are claimed now and at every change. The one call `index.ts` makes. A
 * private session is a process of its own with one registry, which is every registry it runs. Its namespaces are the name router's, fed by
 * `name-router-feed.ts`.
 */
export function claimAddressesFrom (source: ClaimSource): void {
  claimSchemesFrom([source])
}

/**
 * The first registry that claims `scheme`: whether one does, and its row when `handle` stands for it. A handle of any other row of the scheme is
 * not answered by a second registry: the first settles the scheme, the way the address table's claim did.
 */
function registryRowOf (sources: readonly ClaimSource[], handle: string, scheme: string): { readonly claimed: boolean, readonly entry?: IntegrationEntry | undefined } {
  for (const source of sources) {
    const entries = source.entries()
    const claim = claimedSchemes(entries, source.revocationOf).find((found) => found.scheme === scheme)
    if (claim === undefined) continue
    return { claimed: true, ...(handleFor(source, entries, claim) === handle ? { entry: entries.find((entry) => entry.id === claim.row && entry.key === scheme) } : {}) }
  }
  return { claimed: false }
}

/**
 * The row of the registries `handle` stands for, read now: it must still be the active, unrevoked row of `scheme`, in the first registry that
 * claims it (the one whose claim the table kept). Undefined for any other handle, so a call for a row that was switched off, replaced or
 * revoked since the host last heard is refused whatever the host believes.
 */
export function protocolEntryOf (sources: readonly ClaimSource[], handle: string, scheme: string): IntegrationEntry | undefined {
  return registryRowOf(sources, handle, scheme).entry
}

/**
 * The row a protocol brought that `handle` stands for in `scheme`, when a registry holds it, the protocol that reads it is on and not revoked, and the row is tried: the mode the person has for it now,
 * unless the person chose the row for a site (`chosen`, read from main's own store), which tries it as On as the verifier host's walk does (`modeWithSay`, the one rule both read). A revoked row, or one
 * whose protocol is off or idle, is out of `claimedRows` and never runs, chosen or not. The handle names the row and the code that reads it and never the person's mode for it, so a host that was told
 * of the row while it was on still holds the handle after the person switched it Off: main answers that handle for nobody but a row the person chose for a site. A row on Ask is answered: the person is
 * asked before the walk reaches it, and a yes is a load of it.
 */
function declaredRow (sources: readonly ClaimSource[], handle: string, scheme: string, chosen?: ChosenRow): ClaimedRow | undefined {
  for (const source of sources) {
    const entries = source.entries()
    for (const found of claimedRows(entries, source.revocationOf)) {
      if (found.scheme !== scheme || rowHandleFor(source, entries, found) !== handle) continue
      const row = entries.find((entry) => entry.id === found.row && entry.key === found.record)
      const listed = row?.state === 'off' ? 'off' : row?.state === 'ask' ? 'ask' : 'on'
      if (modeWithSay(listed, listed === 'off' && chosen?.(found.row) === true) === 'off') continue
      return found
    }
  }
  return undefined
}

/** The protocol that reads the row of a protocol which `handle` stands for, when a registry holds the row and that protocol is on and not revoked: the integration the row loads through. */
export function declaredRowReaderOf (sources: readonly ClaimSource[], handle: string): IntegrationEntry | undefined {
  for (const source of sources) {
    const entries = source.entries()
    for (const found of claimedRows(entries, source.revocationOf)) {
      if (rowHandleFor(source, entries, found) === handle) return found.reader
    }
  }
  return undefined
}

/**
 * What a call is told of the row `handle` stands for: its id in the person's order, and the name its declaration gave it. For a row another integration brought with an `endpoint`,
 * the way to that server (`CallRow.endpoint`) as `endpointOf` makes it for this call's route, under that integration; with no `endpointOf`, or when it gives none, the call is told of
 * no way to the server and the reader reads nothing for the row. Undefined for a handle that is not a row a protocol brought, which no call serves a row for.
 */
export function protocolRowOf (sources: readonly ClaimSource[], handle: string, scheme: string, endpointOf?: (endpoint: NonNullable<ClaimedRow['endpoint']>) => CallRow['endpoint'], chosen?: ChosenRow): CallRow | undefined {
  const found = declaredRow(sources, handle, scheme, chosen)
  if (found === undefined) return undefined
  const endpoint = found.endpoint === undefined ? undefined : endpointOf?.(found.endpoint)
  return { id: found.row, ...(found.own === undefined ? {} : { own: found.own }), ...(endpoint === undefined ? {} : { endpoint }) }
}

/**
 * The provider that answers for the row `handle` stands for (`protocolEntryOf`). With no registry claiming the scheme, the live scope `scope` names
 * answers when `handle` is its own: the integration its site offered, and no other.
 */
export function protocolProviderOf (sources: readonly ClaimSource[], handle: string, scheme: string, scope?: string, scopes: Pick<ProtocolScopes, 'principalOf'> = protocolScopes, chosen?: ChosenRow): string | undefined {
  const declared = declaredRow(sources, handle, scheme, chosen)
  if (declared !== undefined) return declared.reader.principal
  const found = registryRowOf(sources, handle, scheme)
  if (found.claimed) return found.entry?.principal
  const served = scopes.principalOf(handle, scheme, scope)
  return served === undefined ? undefined : integrationPrincipal(served.origin, served.declarationId) ?? undefined
}

export interface SchemeClaimFeedDeps {
  /** The schemes the address table claims now. */
  readonly claims: () => readonly SchemeClaim[]
  /** Tells the running host; says nothing when none runs, whose next start is given the claims in its config. */
  readonly send: (message: ProtocolSchemesMessage) => void
}

export interface SchemeClaimFeed {
  /** The claims a host started now is given. */
  readonly entries: () => readonly SchemeClaim[]
  /** The table's claims may have changed: the host is told when they are not the ones it holds. */
  readonly changed: () => void
}

export function createSchemeClaimFeed (deps: SchemeClaimFeedDeps): SchemeClaimFeed {
  let handed = '[]'
  return {
    entries () {
      const claims = deps.claims()
      handed = JSON.stringify(claims)
      return claims
    },
    changed () {
      const claims = deps.claims()
      const text = JSON.stringify(claims)
      if (text === handed) return
      handed = text
      deps.send({ type: 'protocol-schemes', schemes: claims })
    }
  }
}

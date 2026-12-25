// What an update writes of what the person accepted: the grant record after it, the code grants it takes back with the declaration that no
// longer lists them or leaves them off, and the standard code an integration stops defining. Pure but for the revoke it is handed.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { GrantedUse, IntegrationGrant, IntegrationGrantItem } from '../../integrations/grant-record.js'
import type { Integration } from '../../contracts/index.js'
import { BROWSER_CALLS_GRANT_ID } from '../../standards/risk-table.js'
import { BROWSER_SCOPE, scopeOfKey } from '../../integrations/registry-model.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import { GATEWAYS_GRANT_ID } from './gateway-words.js'
import type { ItemAnswer } from './install-prompt.js'
import type { PlannedGrant } from './install-plan.js'
import type { LeftOffUse } from './left-off-uses.js'
import { keptInRecord } from './planned-grants.js'
import type { UpdateItem, UpdatePlan } from './update-plan.js'
import { listMoved } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

function mergedGrants (held: readonly IntegrationGrantItem[], given: readonly IntegrationGrantItem[]): readonly IntegrationGrantItem[] {
  return [...held.filter((grant) => !given.some((answer) => answer.id === grant.id)), ...given]
}

function mergedUses (held: readonly GrantedUse[], given: readonly GrantedUse[]): readonly GrantedUse[] {
  const codes = new Set([...held, ...given].map((use) => use.code))
  return [...codes].map((code) => ({ code, groups: [...new Set([...(held.find((use) => use.code === code)?.groups ?? []), ...(given.find((use) => use.code === code)?.groups ?? [])])] }))
}

/** A `name-gateways` row stays only while the offered declaration still lists gateways: a row for hosts it no longer lists would be a grant the person cannot explain. */
export function withoutDroppedGateways (grants: readonly IntegrationGrantItem[], declaration: Integration): readonly IntegrationGrantItem[] {
  return declaration.type === 'name-resolution' && (declaration.gateways ?? []).length > 0 ? grants : grants.filter((grant) => grant.id !== GATEWAYS_GRANT_ID)
}

/** A `browser-calls` row stays only while the offered declaration still provides a code only the browser calls: a row for an answer the node no longer gives would be a grant the person cannot explain. */
export function withoutDroppedBrowserCalls (grants: readonly IntegrationGrantItem[], offered: readonly PlannedGrant[]): readonly IntegrationGrantItem[] {
  return offered.some((grant) => grant.id === BROWSER_CALLS_GRANT_ID) ? grants : grants.filter((grant) => grant.id !== BROWSER_CALLS_GRANT_ID)
}

/** The record of what the person accepted, after the update: what they said yes to now added to what they had, or, for another type, replacing it. */
export function recordAfter (held: IntegrationGrant, item: UpdateItem, given: ItemAnswer | undefined, bundleHash: string | undefined, at: number, report: ConformanceReport | undefined, pins: Readonly<Record<string, string>> | undefined, version: string, lost: ReadonlySet<string>): IntegrationGrant {
  const withBundle = bundleHash === undefined ? held : { ...held, bundleHash }
  const next = item.next
  if (next === undefined) return withBundle
  const typeChanged = item.kind === 'type-changed'
  const { conformance: _kept, listPins: _pins, ...rest } = withBundle
  const base = typeChanged ? rest : withBundle
  return {
    ...base,
    type: next.declaration.type,
    scope: next.declaration.type === 'tunnel' ? scopeOfKey(next.entries[0]?.key ?? BROWSER_SCOPE) : BROWSER_SCOPE,
    declarationHash: next.declarationHash,
    version,
    // What the ledger holds for a kind, and the row that asks again for a declaration that holds keys, are not the record's.
    grants: typeChanged ? keptInRecord(given?.grants ?? []) : withoutDroppedGateways(withoutDroppedBrowserCalls(mergedGrants(held.grants, keptInRecord(given?.grants ?? [])), next.grants), next.declaration),
    // A use the new declaration leaves off or no longer lists is not held, whatever the record held of it before.
    uses: (typeChanged ? given?.uses ?? [] : mergedUses(held.uses.filter((use) => !lost.has(use.code)), given?.uses ?? [])).filter((use) => !next.leftOff.some((left) => left.code === use.code) && (next.declaration.uses ?? []).some((listed) => listed.code === use.code)),
    providerOverrides: typeChanged ? {} : held.providerOverrides,
    ...(report === undefined ? {} : { conformance: { ...report, at } }),
    ...(pins === undefined ? {} : { listPins: pins })
  }
}

/** Takes from the broker the groups `held` records of each use `leftOff` names (left off, or dropped): they go from it as they go from the record, and the answer given is only for the uses that stay. */
export function revokeLeftOff (use: Pick<BrokerUseMethods, 'revokePrincipal'>, principal: Principal, held: IntegrationGrant | undefined, leftOff: readonly Pick<LeftOffUse, 'code'>[]): void {
  for (const left of leftOff) for (const group of held?.uses.find((each) => each.code === left.code)?.groups ?? []) use.revokePrincipal(principal, left.code, group)
}

/** The uses the record holds that the offered declaration no longer lists: they go with the version that dropped them. */
export function droppedUses (held: IntegrationGrant | undefined, item: UpdateItem): readonly GrantedUse[] {
  const next = item.next?.declaration
  return next === undefined ? [] : (held?.uses ?? []).filter((use) => !(next.uses ?? []).some((listed) => listed.code === use.code))
}

/** The code of a standard the integration defined that the new declaration no longer defines under that code, or undefined. */
export function retiredCode (item: UpdateItem): string | undefined {
  const old = item.installed
  if (old.type !== 'standard' || item.next === undefined) return undefined
  const next = item.next.declaration
  return next.type === 'standard' && next.code === old.code ? undefined : old.code
}

/** The refusal when an Address list among `items` describes a coin otherwise than the record pinned: its connected sites would be given other addresses. */
export function relisted (held: (principal: Principal) => IntegrationGrant | undefined, items: ReadonlyArray<Pick<UpdateItem, 'id' | 'principal' | 'next'>>, lists: ReadonlyMap<string, Readonly<Record<string, string>>>): RunRefusal | undefined {
  for (const { id, principal, next } of items) {
    if (next?.declaration.type !== 'address-list') continue
    const pins = held(principal)?.listPins ?? {}
    const codes = Object.entries(lists.get(id) ?? {}).flatMap(([code, pin]) => Object.entries(pins).some(([was, old]) => was === code && old !== pin) ? [code] : [])
    if (codes.length > 0) return listMoved(next.declaration.name, codes)
  }
  return undefined
}

/** The words of a move refused only because a list gives other addresses, which the person is then asked about; undefined for any other outcome. */
export const addressesMovedBy = (outcome: { readonly outcome: string, readonly refusals?: readonly { readonly code: string, readonly words: string }[] }): string | undefined =>
  outcome.refusals?.find((refusal) => refusal.code === 'list-moved')?.words

/** `update` as the question that says `words` asks it: the line stands under the first Address list, and a yes lets the addresses change. */
export function sayingListsMove (update: UpdatePlan, words: string): UpdatePlan {
  const at = update.items.findIndex((item) => item.next?.declaration.type === 'address-list')
  return { ...update, changes: true, listsAccepted: true, items: update.items.map((item, index) => index === at ? { ...item, facts: [...item.facts, words] } : item) }
}

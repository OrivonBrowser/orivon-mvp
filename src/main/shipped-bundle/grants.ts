// What an integration the browser ships holds: what an installed copy of the same declaration would hold had the person accepted every row of the install question as it
// is first drawn (the grant of its type, the servers it declares, and every group of each code it uses), recorded in the two places an install records into: the code-grant
// ledger and the integrations' record. A later start brings it up to what the declaration asks for then, as an accepted update would, and never writes over a switch the person
// turned in Settings for something the declaration still names. It is the same for every shipped integration: nothing here depends on which one it is.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { usesOf } from '../../integrations/dependency-graph.js'
import { BROWSER_SCOPE } from '../../integrations/registry-model.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import { answerOf, offered } from '../integrations/code-grant-plan.js'
import type { ItemAnswer } from '../integrations/install-prompt.js'
import { grantsOf } from '../integrations/install-plan.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { plannedUses } from '../integrations/planned-uses.js'
import type { StandardsRead } from '../integrations/planned-uses.js'
import { netGrantsAfter } from '../integrations/update-apply.js'
import type { ShippedIntegration } from './shipped.js'

export interface ShippedGrantDeps {
  readonly integrations: Pick<IntegrationsService, 'grants'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal'>
  readonly standards: StandardsRead
  readonly now: () => number
  readonly log: (message: string) => void
}

/** What the integration needs of the shipped integration it is seeded for. */
export type ShippedGrantTarget = Pick<ShippedIntegration, 'name' | 'origin' | 'declaration' | 'principal'>

/** What the person would have agreed to: the grant of the type, the servers, and every group of every code the browser describes, and no row the install question draws as off until it is turned on. */
export function acceptedAll ({ declaration }: Pick<ShippedGrantTarget, 'declaration'>, standards: StandardsRead): ItemAnswer {
  const uses = plannedUses(declaration, standards).filter((use) => use.defined)
  return {
    id: declaration.id,
    grants: grantsOf(declaration, standards).map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: grant.startsOff !== true })),
    uses: uses.map((use) => ({ code: use.code, groups: use.groups.map((group) => group.id) }))
  }
}

/**
 * The grants and uses of `held`, brought to what `given` (every group of today's declaration) lists, as an accepted update brings an installed copy: what
 * the person switched is kept for what still exists, a new grant arrives as the install question draws it (a required one on, an optional one off), what
 * the declaration no longer names is gone, and the servers go through `netGrantsAfter`, the merge of an accepted update, so a server that turned required
 * is on. A browser update is the accepted update of the shipped row.
 */
function refreshed ({ declaration }: ShippedGrantTarget, held: IntegrationGrant, given: ItemAnswer): Pick<IntegrationGrant, 'grants' | 'uses'> {
  return {
    grants: netGrantsAfter(given.grants.map((grant) => {
      const had = held.grants.find((each) => each.id === grant.id)
      return had === undefined ? grant : { ...grant, on: had.on }
    }), declaration),
    uses: given.uses.map((use) => {
      const had = held.uses.find((each) => each.code === use.code)
      return had === undefined ? use : { code: use.code, groups: had.groups.filter((group) => use.groups.includes(group)) }
    })
  }
}

/**
 * Brings what a shipped integration holds up to what its declaration asks for, at every start. With no record it records what an install
 * accepted as drawn would hold. With a record of another declaration, a code the declaration newly uses is granted whole, a code or group it no
 * longer names is dropped, and every switch the person turned for what remains is kept, as an accepted update of an installed row leaves it. A code the
 * person switched fully off is in the record with no group (`withUseGroups`), so it stays off: only a code the record does not hold arrives on.
 * `held` when the record is of today's declaration; `updated` when it was brought up to date; `failed` when what was allowed could not be kept (nothing
 * is left half-written), or when the declaration uses codes and the browser describes none of them yet, which a later start settles.
 */
export function seedShippedGrant (shipped: ShippedGrantTarget, deps: ShippedGrantDeps): 'held' | 'seeded' | 'updated' | 'failed' {
  const { declaration, origin, principal, name } = shipped
  const held = deps.integrations.grants.get(principal)
  const declarationHash = declarationHashOf(declaration)
  if (held?.declarationHash === declarationHash) return 'held'
  const given = acceptedAll(shipped, deps.standards)
  if (given.uses.length === 0 && usesOf(declaration).length > 0) {
    deps.log(`[${name}] the browser describes none of the codes it uses, so nothing is recorded yet`)
    return held === undefined ? 'failed' : 'held'
  }
  const wanted = held === undefined ? { grants: given.grants, uses: given.uses } : refreshed(shipped, held, given)
  const uses = plannedUses(declaration, deps.standards)
  const answerOfRecord = (record: Pick<IntegrationGrant, 'grants' | 'uses'>): ItemAnswer => ({ id: declaration.id, grants: record.grants, uses: record.uses })
  // The ledger is told afresh: what it kept of an earlier record is not added to, so a code the declaration dropped is not left granted.
  if (held !== undefined) deps.use.forgetPrincipal(principal)
  deps.use.grantPrincipal(principal, offered(uses, origin), answerOf(answerOfRecord(wanted)), { askedAtInstall: true })
  const record: IntegrationGrant = held === undefined
    ? {
        principal,
        origin,
        declarationId: declaration.id,
        type: declaration.type,
        scope: BROWSER_SCOPE,
        ...wanted,
        providerOverrides: {},
        declarationHash,
        grantedAt: deps.now()
      }
    : { ...held, ...wanted, declarationHash }
  try {
    deps.integrations.grants.put(record)
  } catch (error) {
    deps.use.forgetPrincipal(principal)
    if (held !== undefined && held.uses.length > 0) deps.use.grantPrincipal(principal, offered(uses, origin), answerOf(answerOfRecord(held)), { askedAtInstall: true })
    deps.log(`[${name}] what it may use was not kept: ${String(error)}`)
    return 'failed'
  }
  return held === undefined ? 'seeded' : 'updated'
}

/** Seeds every shipped integration of `list`, and says how each came out. */
export const seedShippedGrants = (list: readonly ShippedGrantTarget[], deps: ShippedGrantDeps): readonly ('held' | 'seeded' | 'updated' | 'failed')[] =>
  list.map((shipped) => seedShippedGrant(shipped, deps))

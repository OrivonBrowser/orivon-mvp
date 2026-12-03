// What the built-in web3:// integration holds: what an installed protocol would hold had the person accepted every row of the install question as it
// is first drawn (the grant of its type, and every group of each code it uses), recorded in the two places an install records into: the code-grant ledger
// and the integrations' record. A later start brings it up to what the declaration asks for then, as an accepted update would, and never writes over a
// switch the person turned in Settings for something the declaration still names.
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../integration/declaration.js'
import type { BrokerUseMethods } from '../../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { answerOf, offered } from '../../../main/integrations/code-grant-plan.js'
import type { ItemAnswer } from '../../../main/integrations/install-prompt.js'
import { grantsOf } from '../../../main/integrations/install-plan.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { plannedUses } from '../../../main/integrations/planned-uses.js'
import type { StandardsRead } from '../../../main/integrations/planned-uses.js'
import { netGrantsAfter } from '../../../main/integrations/update-apply.js'
import { WEB3_PRINCIPAL } from './host-spec.js'

export interface Web3GrantDeps {
  readonly integrations: Pick<IntegrationsService, 'grants'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal'>
  readonly standards: StandardsRead
  readonly now: () => number
  readonly log: (message: string) => void
}

/** What the person would have agreed to: the grant of the type and every group of every code the browser describes, and no row the install question draws as off until it is turned on. */
export function acceptedAll (standards: StandardsRead): ItemAnswer {
  const uses = plannedUses(WEB3_DECLARATION, standards).filter((use) => use.defined)
  return {
    id: WEB3_DECLARATION.id,
    grants: grantsOf(WEB3_DECLARATION, standards).map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: grant.startsOff !== true })),
    uses: uses.map((use) => ({ code: use.code, groups: use.groups.map((group) => group.id) }))
  }
}

/**
 * The grants and uses of `held`, brought to what `given` (every group of today's declaration) lists, as an accepted update brings an installed copy: what
 * the person switched is kept for what still exists, a new grant arrives as the install question draws it (a required one on, an optional one off), what
 * the declaration no longer names is gone, and the servers go through `netGrantsAfter`, the merge of an accepted update, so a server that turned required
 * is on. A browser update is the accepted update of the shipped row.
 */
function refreshed (held: IntegrationGrant, given: ItemAnswer): Pick<IntegrationGrant, 'grants' | 'uses'> {
  return {
    grants: netGrantsAfter(given.grants.map((grant) => {
      const had = held.grants.find((each) => each.id === grant.id)
      return had === undefined ? grant : { ...grant, on: had.on }
    }), WEB3_DECLARATION),
    uses: given.uses.map((use) => {
      const had = held.uses.find((each) => each.code === use.code)
      return had === undefined ? use : { code: use.code, groups: had.groups.filter((group) => use.groups.includes(group)) }
    })
  }
}

/** What the ledger is told is allowed: the record's own uses, as an install records them. */
const answerOfRecord = (record: Pick<IntegrationGrant, 'grants' | 'uses'>): ItemAnswer => ({ id: WEB3_DECLARATION.id, grants: record.grants, uses: record.uses })

/**
 * Brings what the browser's web3:// integration holds up to what its declaration asks for, at every start. With no record it records what an install
 * accepted as drawn would hold. With a record of another declaration, a code the declaration newly uses is granted whole, a code or group it no
 * longer names is dropped, and every switch the person turned for what remains is kept, as an accepted update of an installed row leaves it. A code the
 * person switched fully off is in the record with no group (`withUseGroups`), so it stays off: only a code the record does not hold arrives on.
 * `held` when the record is of today's declaration; `updated` when it was brought up to date; `failed` when what was allowed could not be kept (nothing
 * is left half-written), or when the browser describes none of the codes it uses yet, which a later start settles.
 */
export function seedWeb3Grant (deps: Web3GrantDeps): 'held' | 'seeded' | 'updated' | 'failed' {
  const held = deps.integrations.grants.get(WEB3_PRINCIPAL)
  const declarationHash = declarationHashOf(WEB3_DECLARATION)
  if (held?.declarationHash === declarationHash) return 'held'
  const given = acceptedAll(deps.standards)
  if (given.uses.length === 0) {
    deps.log('[builtin-web3] the browser describes none of the codes it uses, so nothing is recorded yet')
    return held === undefined ? 'failed' : 'held'
  }
  const wanted = held === undefined ? { grants: given.grants, uses: given.uses } : refreshed(held, given)
  const uses = plannedUses(WEB3_DECLARATION, deps.standards)
  // The ledger is told afresh: what it kept of an earlier record is not added to, so a code the declaration dropped is not left granted.
  if (held !== undefined) deps.use.forgetPrincipal(WEB3_PRINCIPAL)
  deps.use.grantPrincipal(WEB3_PRINCIPAL, offered(uses, WEB3_ORIGIN), answerOf(answerOfRecord(wanted)), { askedAtInstall: true })
  const record: IntegrationGrant = held === undefined
    ? {
        principal: WEB3_PRINCIPAL,
        origin: WEB3_ORIGIN,
        declarationId: WEB3_DECLARATION.id,
        type: 'protocol',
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
    deps.use.forgetPrincipal(WEB3_PRINCIPAL)
    if (held !== undefined && held.uses.length > 0) deps.use.grantPrincipal(WEB3_PRINCIPAL, offered(uses, WEB3_ORIGIN), answerOf(answerOfRecord(held)), { askedAtInstall: true })
    deps.log(`[builtin-web3] what it may use was not kept: ${String(error)}`)
    return 'failed'
  }
  return held === undefined ? 'seeded' : 'updated'
}

// What the built-in web3:// integration holds from the first start: what an installed protocol would hold had the person accepted every row of the
// install question as it is first drawn (the grant of its type, and every group of each code it uses). It is recorded once, when no record
// of its principal exists, in the two places an install records into: the code-grant ledger and the integrations' record. From then on the
// person's switches in Settings are the only thing that changes it, and a start never writes over them.
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../../builtin-web3/declaration.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { BROWSER_SCOPE } from '../../integrations/registry-model.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import { answerOf, offered } from '../integrations/code-grant-plan.js'
import type { ItemAnswer } from '../integrations/install-prompt.js'
import { grantsOf } from '../integrations/install-plan.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { plannedUses } from '../integrations/planned-uses.js'
import type { StandardsRead } from '../integrations/planned-uses.js'
import { WEB3_PRINCIPAL } from './host-spec.js'

export interface Web3GrantDeps {
  readonly integrations: Pick<IntegrationsService, 'grants'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal'>
  readonly standards: StandardsRead
  readonly now: () => number
  readonly log: (message: string) => void
}

/** What the person would have agreed to: the grant of the type and every group of every code the browser describes. */
export function acceptedAll (standards: StandardsRead): ItemAnswer {
  const uses = plannedUses(WEB3_DECLARATION, standards).filter((use) => use.defined)
  return {
    id: WEB3_DECLARATION.id,
    grants: grantsOf(WEB3_DECLARATION, standards).map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: true })),
    uses: uses.map((use) => ({ code: use.code, groups: use.groups.map((group) => group.id) }))
  }
}

/**
 * Records the grants if none are held. `held` when a record exists; `failed` when what was allowed could not be kept (nothing is left half-written),
 * or when the browser describes none of the codes it uses yet, which a later start settles.
 */
export function seedWeb3Grant (deps: Web3GrantDeps): 'held' | 'seeded' | 'failed' {
  if (deps.integrations.grants.get(WEB3_PRINCIPAL) !== undefined) return 'held'
  const given = acceptedAll(deps.standards)
  if (given.uses.length === 0) {
    deps.log('[builtin-web3] the browser describes none of the codes it uses, so nothing is recorded yet')
    return 'failed'
  }
  const uses = plannedUses(WEB3_DECLARATION, deps.standards)
  deps.use.grantPrincipal(WEB3_PRINCIPAL, offered(uses, WEB3_ORIGIN), answerOf(given), { askedAtInstall: true })
  const record: IntegrationGrant = {
    principal: WEB3_PRINCIPAL,
    origin: WEB3_ORIGIN,
    declarationId: WEB3_DECLARATION.id,
    type: 'protocol',
    scope: BROWSER_SCOPE,
    grants: given.grants,
    uses: given.uses,
    providerOverrides: {},
    declarationHash: declarationHashOf(WEB3_DECLARATION),
    grantedAt: deps.now()
  }
  try {
    deps.integrations.grants.put(record)
  } catch (error) {
    deps.use.forgetPrincipal(WEB3_PRINCIPAL)
    deps.log(`[builtin-web3] what it may use was not kept: ${String(error)}`)
    return 'failed'
  }
  return 'seeded'
}

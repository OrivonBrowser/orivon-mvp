// What a start does about the grants the broker holds for an integration's principal that no row of the registry lists. An install writes the grants before it lists the row and takes them back
// when it is refused or cut short; a take-back that failed (a ledger that could not be written) leaves grants with no row, and a later install of the same declaration, or a site that
// offers it to run for itself, would meet grants nobody asked for. The browser takes them back at the start, once the rows are read and between installs, and says how many integrations it did it for.
// An integration holds code grants, capability kinds, or both, so a principal is found through the ledger of either.
// It judges each principal alone and spares what it cannot tell:
// - a principal a row lists, a built-in row included, or that a grant record or a record this build cannot read names;
// - one whose site's rows were not all read, and the whole pass while a file of the registry cannot be used or in a private session, whose rows are a view of the profile's;
// - one the person chose to run on the fly: it is run by its site alone and has no row.
// A site's own grants and an extension's are never listed here: the broker names only the principals of integrations.
import type { Broker } from '../../broker/broker-contracts.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import { failureDetail, noteProblem } from '../diagnostics/problem-hook.js'
import { holdsPrincipal } from './held-principal.js'
import type { IntegrationsService } from './integrations-service.js'

/** What a pass reads and may change. */
export interface GrantsWithoutRows {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'loadedWholeFor' | 'unreadPrincipalsOf' | 'blockedFiles' | 'privateSession'>
  /** Which integrations hold grants (`integrationPrincipals`) and takes back everything stored for one (`forgetPrincipal`). */
  readonly use: Pick<BrokerUseMethods, 'integrationPrincipals' | 'forgetPrincipal'>
  /** Which integrations hold capability kinds (`integrationPrincipalsWithKinds`) and takes them back (`forgetOrigin`). */
  readonly broker: Pick<Broker, 'forgetOrigin' | 'integrationPrincipalsWithKinds'>
  /** Whether a site's own integration is chosen to run on the fly: it holds its grants with no row, and keeps them. */
  readonly onTheFly: (principal: Principal) => boolean
  readonly log: (message: string) => void
}

/** What a pass did, in whole numbers: the integrations it took the grants of, the ones it left alone because it could not tell, and the ones it could not take them from. */
export interface GrantsWithoutRowsResult {
  readonly forgotten: number
  readonly spared: number
  readonly failed: number
}

const NOTHING: GrantsWithoutRowsResult = { forgotten: 0, spared: 0, failed: 0 }

/** Whether a row, built in or not, or a record names `principal`. */
function listed (integrations: GrantsWithoutRows['integrations'], principal: Principal): boolean {
  return integrations.entries().some((entry) => entry.principal === principal) || integrations.grants.get(principal) !== undefined || holdsPrincipal(integrations, principal)
}

/** How many of `taken` the ledger still names as holding a capability kind; all of them when it cannot say. Never throws. */
async function stillNamed (broker: GrantsWithoutRows['broker'], taken: readonly Principal[], log: GrantsWithoutRows['log']): Promise<number> {
  if (taken.length === 0) return 0
  try {
    const named = new Set(await broker.integrationPrincipalsWithKinds())
    return taken.filter((principal) => named.has(principal)).length
  } catch (error) {
    log(`[integrations] the integrations that hold capability kinds could not be listed again, so ${String(taken.length)} taken back were not confirmed: ${failureDetail(error) ?? 'unknown failure'}`)
    return taken.length
  }
}

/**
 * Takes back the grants of every integration principal the broker holds some for and no row lists. A start runs it between installs, after the rows are read: nothing here waits
 * for the person, and one principal that cannot be taken from does not keep the others from it. Never throws.
 */
export async function forgetGrantsWithoutRows (deps: GrantsWithoutRows): Promise<GrantsWithoutRowsResult> {
  const { integrations, use, broker, log } = deps
  if (integrations.privateSession || integrations.blockedFiles().length > 0) return NOTHING
  let held: readonly Principal[]
  let withKinds: readonly Principal[]
  try {
    // A list that leaves some out would hide a grant, so the broker throws rather than give one: nothing is taken back then. An integration that holds capability kinds and no code grant is named by the second list alone.
    const withCode = use.integrationPrincipals()
    withKinds = await broker.integrationPrincipalsWithKinds()
    held = [...new Set([...withCode, ...withKinds])]
  } catch (error) {
    log(`[integrations] the integrations that hold grants could not be listed, so none that no row lists was looked at: ${failureDetail(error) ?? 'unknown failure'}`)
    return NOTHING
  }
  let forgotten = 0
  let spared = 0
  let failed = 0
  const taken: Principal[] = []
  for (const principal of held) {
    const parsed = parsePrincipal(principal)
    if (parsed?.kind !== 'integration') continue
    // Read at the moment it is taken, with nothing awaited between, so a row that came in meanwhile is never judged by an earlier read. A principal something lists is not counted as left.
    if (listed(integrations, principal) || deps.onTheFly(principal)) continue
    if (!integrations.loadedWholeFor(parsed.origin)) {
      spared++
      continue
    }
    try {
      // The capability kinds go first: the code grants (or the kinds themselves, for a principal that has no code grant) list this principal at the next start, so a step that fails leaves it to be found again.
      await broker.forgetOrigin(principal)
      use.forgetPrincipal(principal)
      forgotten++
      if (withKinds.includes(principal)) taken.push(principal)
    } catch (error) {
      failed++
      log(`[integrations] the grants of an integration that no row lists could not all be taken back: ${failureDetail(error) ?? 'unknown failure'}`)
    }
  }
  // `forgetOrigin` resolves when the disk would not delete a stored file, so a principal the ledger still names was not taken back: it is counted as left, and found again at the next start.
  const kept = await stillNamed(broker, taken, log)
  forgotten -= kept
  failed += kept
  if (forgotten > 0) log(`[integrations] the grants of ${String(forgotten)} integrations that no row lists were taken back at the start`)
  if (spared > 0) log(`[integrations] the grants of ${String(spared)} integrations that no row lists were left, since the rows of their site were not all read`)
  if (failed > 0) noteProblem({ area: 'integration', summary: 'Permissions an integration held that no installed integration lists could not all be taken back at the start. The next start tries again.', code: 'grants-without-row-kept' })
  return { forgotten, spared, failed }
}

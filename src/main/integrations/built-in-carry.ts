// What the person gave a built-in row that an earlier build ran under a principal of its own goes to the row that took it over (a packet's
// `BuiltInCarry`), once, when that row is there: what they allowed it is allowed and nothing else is, with the daily limits they set and the providers they chose for it alone, and the
// mode they chose for an agent moves with it. The row's switch and private windows choice are carried with the other rows' modes (`registry-assembly.ts`).
//
// The earlier record is what says a move is still owed: it is deleted only once the new record and the ledger say what it said, so a move that
// could not be written is made again at the next start. A row the person was never asked about starts as any added row does. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { Integration } from '../../contracts/index.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { agentModes } from '../agent-floor/seat.js'
import type { SubsystemContext } from '../registry.js'
import type { IntegrationsService } from './integrations-service.js'

/** One row that took over: the principal the earlier row ran as, and the one the new row runs as. */
export interface BuiltInCarried {
  readonly was: Principal
  readonly now: Principal
}

export interface BuiltInCarryDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'privateSession'>
  readonly use: Pick<BrokerUseMethods, 'revokePrincipal' | 'restorePrincipal' | 'grantedPrincipal' | 'forgetPrincipal'>
  /** Moves the mode the person chose for `was` to `now`; false when it could not be written, so the move is made again. */
  readonly moveMode: (was: Principal, now: Principal) => boolean
  readonly log: (message: string) => void
}

/**
 * `record`, the new row's as its package drew it, with the person's answers of `earlier` in place of the drawn ones: of each code `declaration` may do without, the groups they allowed the earlier
 * row, and none of a code they allowed it nothing of. A code it cannot do without keeps what it was given.
 */
export function carriedInto (record: IntegrationGrant, earlier: IntegrationGrant, declaration: Integration): IntegrationGrant {
  const groupsOf = (from: IntegrationGrant, code: string): readonly string[] => from.uses.find((use) => use.code === code)?.groups ?? []
  const declared = declaration.uses ?? []
  const uses = declared.flatMap(({ code, optional }) => {
    const groups = groupsOf(optional === true ? earlier : record, code)
    return groups.length === 0 ? [] : [{ code, groups }]
  })
  const grants = record.grants.map((grant) => grant.optional ? { ...grant, on: earlier.grants.find((each) => each.id === grant.id)?.on ?? grant.on } : grant)
  const chosen = Object.entries(earlier.providerOverrides).filter(([code]) => declared.some((use) => use.code === code))
  return { ...record, uses, grants, providerOverrides: { ...record.providerOverrides, ...Object.fromEntries(chosen) } }
}

/** What the broker holds for `now` becomes what `next` lists, each group with the daily limit the person had set for `was`: a limit is kept only with its row, so a row that holds another is given again. */
function carryLedger (use: BuiltInCarryDeps['use'], next: IntegrationGrant, was: Principal, now: Principal): void {
  const limits = use.grantedPrincipal(was)
  const held = use.grantedPrincipal(now)
  const wanted = next.uses.flatMap(({ code, groups }) => groups.map((group) => ({ code, group, limit: limits.find((each) => each.code === code && each.group === group)?.dailyBudget })))
  for (const row of held) {
    const kept = wanted.find((each) => each.code === row.code && each.group === row.group)
    if (kept === undefined || kept.limit !== row.dailyBudget) use.revokePrincipal(now, row.code, row.group)
  }
  // A group the ledger still holds is left as it is.
  for (const { code, group, limit } of wanted) use.restorePrincipal(now, code, [group], limit === undefined ? {} : { [group]: limit })
}

function move (deps: BuiltInCarryDeps, { was, now }: BuiltInCarried): void {
  const { integrations, use } = deps
  const row = integrations.entries().find((entry) => entry.principal === now)
  if (row?.declaration === undefined) return
  if (!deps.moveMode(was, now)) return
  const earlier = integrations.grants.get(was)
  const record = integrations.grants.get(now)
  if (earlier === undefined || record === undefined) return
  const next = carriedInto(record, earlier, row.declaration)
  integrations.grants.put(next)
  carryLedger(use, next, was, now)
  integrations.grants.delete(was)
  use.forgetPrincipal(was)
}

/** Makes each move still owed. A private session makes none. Never throws: a move that fails is logged and made at the next start. */
export function carryBuiltInRecords (deps: BuiltInCarryDeps, carries: readonly BuiltInCarried[]): void {
  if (deps.integrations.privateSession) return
  for (const carry of carries) {
    try {
      move(deps, carry)
    } catch (error) {
      deps.log(`[integrations] what was allowed to ${carry.was} was not carried to ${carry.now}: ${String(error)}`)
    }
  }
}

/** The moves still owed, as one step a start runs: nothing while the registry or the broker is not there yet, and none made before the modes of the agents are read. */
export function builtInCarryStep (ctx: Pick<SubsystemContext, 'integrations' | 'broker' | 'integrationInstall'>): () => void {
  const moveMode: BuiltInCarryDeps['moveMode'] = (was, now) => agentModes()?.move(was, now) ?? false
  return () => {
    const { integrations, broker } = ctx
    if (integrations === undefined || broker === undefined) return
    carryBuiltInRecords({ integrations, use: broker.use, moveMode, log: (message) => { console.warn(message) } }, ctx.integrationInstall?.builtInCarries ?? [])
  }
}

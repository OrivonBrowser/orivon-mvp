// What the person gave a built-in row that an earlier build ran under a principal of its own goes to the row that took it over (a packet's
// `BuiltInCarry`), once, when that row is there: what they did not allow is not allowed to it, the daily limits they set stay, and the mode they chose
// for an agent moves with it. The row's switch and private windows choice are carried with the other rows' modes (`registry-assembly.ts`).
//
// The earlier record is what says a move is still owed: it is deleted only once the new record and the ledger say what it said, so a move that
// could not be written is made again at the next start. A row the person was never asked about starts as any added row does. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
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

/** `record` narrowed to what `earlier` holds: nothing the person did not allow before is allowed to the row that took over. */
export function narrowedTo (record: IntegrationGrant, earlier: IntegrationGrant): IntegrationGrant {
  const uses = record.uses.flatMap((use) => {
    const groups = use.groups.filter((group) => earlier.uses.find((each) => each.code === use.code)?.groups.includes(group) === true)
    return groups.length === 0 ? [] : [{ code: use.code, groups }]
  })
  const grants = record.grants.map((grant) => grant.optional && earlier.grants.find((each) => each.id === grant.id)?.on === false ? { ...grant, on: false } : grant)
  return { ...record, uses, grants }
}

function move (deps: BuiltInCarryDeps, { was, now }: BuiltInCarried): void {
  const { integrations, use } = deps
  if (!integrations.entries().some((row) => row.principal === now)) return
  if (!deps.moveMode(was, now)) return
  const earlier = integrations.grants.get(was)
  const record = integrations.grants.get(now)
  if (earlier === undefined || record === undefined) return
  const budgets = use.grantedPrincipal(was)
  const next = narrowedTo(record, earlier)
  integrations.grants.put(next)
  for (const held of record.uses) {
    for (const group of held.groups) {
      const kept = next.uses.find((each) => each.code === held.code)?.groups.includes(group) === true
      const budget = budgets.find((each) => each.code === held.code && each.group === group)?.dailyBudget
      if (kept && budget === undefined) continue
      // Taken back and, when kept, given again with the limit the person had set: the ledger keeps a limit only with its row.
      if (use.revokePrincipal(now, held.code, group) && kept && budget !== undefined) use.restorePrincipal(now, held.code, [group], { [group]: budget })
    }
  }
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

/** The moves still owed, as one step a start runs: nothing while the registry or the broker is not there yet. */
export function builtInCarryStep (ctx: Pick<SubsystemContext, 'integrations' | 'broker' | 'integrationInstall'>, moveMode: BuiltInCarryDeps['moveMode']): () => void {
  return () => {
    const { integrations, broker } = ctx
    if (integrations === undefined || broker === undefined) return
    carryBuiltInRecords({ integrations, use: broker.use, moveMode, log: (message) => { console.warn(message) } }, ctx.integrationInstall?.builtInCarries ?? [])
  }
}

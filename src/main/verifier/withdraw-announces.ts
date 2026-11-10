// What Delete does first about a site's announces: the node is told to stop announcing each root the principal announced, before the pins under them are
// let go of. Only a principal that asked the node to announce is asked about, and only while the node announces at all, so a Delete of an ordinary site
// starts no publishing route. A failure is the reason something may remain, as for a pin; the counts and log lines are fixed words (`forgotten-stats.ts`).
// Durable: no Electron.
import type { IpfsForgetOp } from '../../protocols/verifier-host/keep-protocol.js'
import type { HostReplies } from '../../protocols/verifier-host/protocol.js'
import type { Profile } from '../route/site-partition.js'
import type { CodePartitions } from './code-partitions.js'
import type { Remains } from './code-files-forget.js'
import type { ForgetStats } from './forgotten-stats.js'

/** How long the node is given for each ask: the same as for a pin. */
const CALL_DEADLINE_MS = 30_000
/** The most times the list is read again after a round of withdrawals, which bounds a node that keeps listing what it was told to stop announcing. */
const MAX_ROUNDS = 20

export interface WithdrawalDeps {
  readonly partitions: () => CodePartitions
  /** Whether the node announces now: the person keeps sites announced and has set a relay. With either missing there is nothing to ask. */
  readonly announcing: () => boolean
  readonly publish: (principal: string, profile: Profile | undefined, publish: IpfsForgetOp, deadlineMs: number) => Promise<HostReplies['ipfs-publish']>
  readonly stats: ForgetStats
  /** Called after the node was told to stop announcing something. */
  readonly changed?: () => void
}

/** The withdrawal of one principal's announces in the partition of a profile: undefined when nothing remains announced, else why something may. */
export function createWithdrawal (deps: WithdrawalDeps): (principal: string, profile: Profile | undefined) => Promise<Remains | undefined> {
  return async (principal, profile) => {
    if (!deps.partitions().hasAnnounced(principal) || !deps.announcing()) return undefined
    let remains: Remains | undefined
    const failed = (reply: Extract<HostReplies['ipfs-publish'], { ok: false }>): Remains => ({ reason: reply.reason, unavailable: reply.failure === 'unavailable' })
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const listed = await deps.publish(principal, profile, { op: 'provided' }, CALL_DEADLINE_MS)
        if (!listed.ok) {
          // The host refuses only a partition name it would never announce in.
          if (listed.failure !== 'refused') remains ??= failed(listed)
          break
        }
        if (listed.published.op !== 'provided') {
          remains ??= { reason: 'the node answered something else than the list', unavailable: false }
          break
        }
        let withdrawn = 0
        for (const { cid } of listed.published.provided) {
          const reply = await deps.publish(principal, profile, { op: 'unprovide', cid }, CALL_DEADLINE_MS)
          if (reply.ok) {
            withdrawn++
            deps.stats.note('unprovided')
          } else if (reply.failure !== 'not-found') {
            deps.stats.note('unprovide-failed')
            remains ??= failed(reply)
            if (reply.failure === 'unavailable') return remains
          }
        }
        // A list that names roots the node says it does not announce cannot be emptied by asking again.
        if (withdrawn === 0) break
      }
    } catch (error) {
      deps.stats.note('unprovide-failed')
      return { reason: error instanceof Error ? error.message : String(error), unavailable: true }
    } finally {
      deps.changed?.()
    }
    return remains
  }
}

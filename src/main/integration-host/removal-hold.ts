// The installed integrations whose removal or update is under way. While one is, nothing starts its host or the server of its tunnel,
// though its row and its grants are listed until the removal gets to them: a call that waited for the host's end would otherwise
// find the row and start a new host in the session the end had just cleared. No Electron: the subsystem reads its specs through it.
import type { Principal } from '../../broker/policy/principal.js'
import type { HostedCondition } from '../../integrations/lifetime.js'
import type { HostSpec } from './host-pool.js'

export interface RemovalHold {
  /**
   * The removal of `principal` begins: nothing starts it from here. Counted, so two removals of one integration each hold it. A start that refuses a principal for the run says why
   * and never allows it, so the hold stands for the run, also for the same principal installed again after a removal.
   */
  refuse: (principal: Principal, why?: string) => void
  /** One removal of `principal` is over, because its row is gone or it was refused. */
  allow: (principal: Principal) => void
  holds: (principal: Principal) => boolean
  /** What a start said when it refused `principal`, while the hold stands; a removal's own hold says nothing. */
  whyHeld: (principal: Principal) => string | undefined
  /** `read`, answering nothing for a principal on hold. */
  except: <T>(read: (principal: Principal) => T | null) => (principal: Principal) => T | null
}

export function createRemovalHold (): RemovalHold {
  const removals = new Map<Principal, number>()
  const reasons = new Map<Principal, string>()
  const holds = (principal: Principal): boolean => (removals.get(principal) ?? 0) > 0
  return {
    refuse: (principal, why) => {
      removals.set(principal, (removals.get(principal) ?? 0) + 1)
      if (why !== undefined) reasons.set(principal, why)
    },
    allow: (principal) => {
      const left = (removals.get(principal) ?? 0) - 1
      if (left > 0) removals.set(principal, left)
      else {
        removals.delete(principal)
        reasons.delete(principal)
      }
    },
    holds,
    whyHeld: (principal) => holds(principal) ? reasons.get(principal) : undefined,
    except: (read) => (principal) => holds(principal) ? null : read(principal)
  }
}

export interface HeldSpecs {
  /** The spec of an installed or tested integration, none while it is on hold. */
  specOf: (principal: Principal) => HostSpec | null
  /** The lifetime manager's reader: `specOf`, or the on-the-fly spec, none while the principal is on hold. */
  lifetimeSpecOf: (principal: Principal) => HostSpec | null
}

/** The readers the pool, the tunnels and the lifetime manager start hosts from, all answering nothing for a principal on hold. */
export function heldSpecs (deps: {
  hold: RemovalHold
  testing: ReadonlyMap<Principal, HostSpec>
  installed: (principal: Principal) => HostSpec | null
  onTheFly: (principal: Principal) => HostSpec | null
}): HeldSpecs {
  const specOf = deps.hold.except((principal: Principal) => deps.testing.get(principal) ?? deps.installed(principal))
  return { specOf, lifetimeSpecOf: deps.hold.except((principal) => specOf(principal) ?? deps.onTheFly(principal)) }
}

/**
 * `read`, except that a principal a start refused for the run reads as one Orivon could not start, in the words the start gave: its row and its report say so, whether it is the one the start
 * found or the same principal installed again.
 */
export const heldCondition = (hold: Pick<RemovalHold, 'whyHeld'>, read: (principal: Principal) => HostedCondition | undefined) => (principal: Principal): HostedCondition | undefined => {
  const why = hold.whyHeld(principal)
  return why === undefined ? read(principal) : { status: 'needs-setup', reason: why, startFailed: true }
}

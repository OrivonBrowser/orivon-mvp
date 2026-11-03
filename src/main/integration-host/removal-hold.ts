// The installed integrations whose removal is under way. While one is, nothing starts its host or the server of its tunnel,
// though its row and its grants are listed until the removal gets to them: a call that waited for the host's end would otherwise
// find the row and start a new host in the session the end had just cleared. No Electron: the subsystem reads its specs through it.
import type { Principal } from '../../broker/policy/principal.js'

export interface RemovalHold {
  /** The removal of `principal` begins: nothing starts it from here. Counted, so two removals of one integration each hold it. */
  refuse: (principal: Principal) => void
  /** One removal of `principal` is over, because its row is gone or it was refused. */
  allow: (principal: Principal) => void
  holds: (principal: Principal) => boolean
  /** `read`, answering nothing for a principal on hold. */
  except: <T>(read: (principal: Principal) => T | null) => (principal: Principal) => T | null
}

export function createRemovalHold (): RemovalHold {
  const removals = new Map<Principal, number>()
  const holds = (principal: Principal): boolean => (removals.get(principal) ?? 0) > 0
  return {
    refuse: (principal) => { removals.set(principal, (removals.get(principal) ?? 0) + 1) },
    allow: (principal) => {
      const left = (removals.get(principal) ?? 0) - 1
      if (left > 0) removals.set(principal, left)
      else removals.delete(principal)
    },
    holds,
    except: (read) => (principal) => holds(principal) ? null : read(principal)
  }
}

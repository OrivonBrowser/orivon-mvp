// Which hosts are answering a call now, and when each last finished one. A host answering is in use, however long the call takes (a wallet
// operation has no deadline), so the idle timer counts from the end of its last answer and not from the call that started it. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import type { TunnelKind } from '../route/route-state.js'
import { hostIdOf } from './host-pool.js'

export interface CallsInFlight {
  /** Counts a call the host of `principal` (its instance on `route`, when given) is answering; the returned release is idempotent. A stream is held until it ends. */
  hold: (principal: Principal, route?: TunnelKind) => () => void
  answering: (principal: Principal, route?: TunnelKind) => boolean
  /** When the host last finished a call; undefined while it has finished none. */
  answeredAt: (principal: Principal, route?: TunnelKind) => number | undefined
}

export function createCallsInFlight (now: () => number = () => Date.now()): CallsInFlight {
  const open = new Map<string, number>()
  const ended = new Map<string, number>()
  return {
    hold: (principal, route) => {
      const host = hostIdOf(principal, route)
      open.set(host, (open.get(host) ?? 0) + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        ended.set(host, now())
        const left = (open.get(host) ?? 1) - 1
        if (left <= 0) open.delete(host)
        else open.set(host, left)
      }
    },
    answering: (principal, route) => open.has(hostIdOf(principal, route)),
    answeredAt: (principal, route) => ended.get(hostIdOf(principal, route))
  }
}

/** The one the channels write and the idle timers read. */
export const callsInFlight = createCallsInFlight()

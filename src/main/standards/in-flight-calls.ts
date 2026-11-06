// The calls the standards router has in flight, by the principal that made them, so the browser can end every call of one principal
// (the AI agent's Stop, or its switch turned off). A call is listed from the moment it is admitted until its answer, or its stream,
// has ended. No Electron.
import type { Principal } from '../../broker/policy/principal.js'

/** A call listed as in flight: its signal is the asker's and also fires when the call is ended; `release` is idempotent. */
export interface TrackedFlight {
  readonly signal: AbortSignal
  readonly release: () => void
}

export interface InFlightCalls {
  track: (principal: Principal, asker: AbortSignal) => TrackedFlight
  /** Ends every call of `principal` as if its asker had left, each answering `closed`; returns how many. */
  cancel: (principal: Principal) => number
}

export function createInFlightCalls (): InFlightCalls {
  const inFlight = new Map<Principal, Set<AbortController>>()
  return {
    track (principal, asker) {
      const own = new AbortController()
      const calls = inFlight.get(principal) ?? new Set<AbortController>()
      calls.add(own)
      inFlight.set(principal, calls)
      return {
        signal: AbortSignal.any([asker, own.signal]),
        release: () => {
          calls.delete(own)
          if (calls.size === 0 && inFlight.get(principal) === calls) inFlight.delete(principal)
        }
      }
    },
    cancel (principal) {
      const calls = [...inFlight.get(principal) ?? []]
      inFlight.delete(principal)
      for (const call of calls) call.abort(Object.assign(new Error('the call was ended'), { code: 'closed' }))
      return calls.length
    }
  }
}

// The calls the standards router has under way, in two views. The work a provider has not finished, per key: a caller that stops
// waiting does not always stop the work, so the router counts the work and not the wait, and the limit on calls in flight then
// bounds what can be started. And the calls listed by the principal that made them, from admission until the answer, or the stream,
// has ended, so the browser can end every call of one principal (the AI agent's Stop, or its switch turned off). No Electron.
import { USE_LIMITS } from '../../contracts/index.js'
import type { Principal } from '../../broker/policy/principal.js'
import { armDeadline } from '../../standards/call-context.js'

/** A call listed as in flight: its signal is the asker's and also fires when the call is ended; `release` is idempotent. */
export interface TrackedCall {
  readonly signal: AbortSignal
  readonly release: () => void
}

export interface ProviderWork {
  /** How many calls held under `key` have not ended. */
  count (key: string): number
  /**
   * Counts `work` against `key` until it ends, whoever has stopped waiting for it; a provider that never ends frees the slot one `maxCallMs` after the deadline.
   * A call with no deadline has none to count from: its slot is freed one `maxCallMs` after its asker leaves (`abandoned`), and never while the asker waits.
   * The promise settles when the slot is freed, by either.
   */
  hold (key: string, work: Promise<unknown>, deadlineAt: number, abandoned?: AbortSignal): Promise<void>
  /** Lists a call of `principal` until `release`; the signal it returns is `asker`'s, and also fires when `cancel` ends the call. */
  track (principal: Principal, asker: AbortSignal): TrackedCall
  /** Ends every call of `principal` as if its asker had left, each answering `closed`; returns how many. */
  cancel (principal: Principal): number
}

export function createProviderWork (now: () => number): ProviderWork {
  const running = new Map<string, number>()
  const inFlight = new Map<Principal, Set<AbortController>>()
  return {
    count: (key) => running.get(key) ?? 0,
    hold (key, work, deadlineAt, abandoned) {
      running.set(key, (running.get(key) ?? 0) + 1)
      let released = false
      let backstop: ReturnType<typeof setTimeout> | undefined
      let freed: () => void = () => {}
      const freedSlot = new Promise<void>((resolve) => { freed = resolve })
      const armAfterLeaving = (): void => {
        if (released) return
        backstop = setTimeout(release, USE_LIMITS.maxCallMs)
        backstop.unref?.()
      }
      function release (): void {
        if (released) return
        released = true
        clearTimeout(backstop)
        abandoned?.removeEventListener('abort', armAfterLeaving)
        freed()
        const left = (running.get(key) ?? 1) - 1
        if (left <= 0) running.delete(key)
        else running.set(key, left)
      }
      backstop = armDeadline(deadlineAt + USE_LIMITS.maxCallMs, now(), release)
      backstop?.unref?.()
      if (backstop === undefined && abandoned !== undefined) {
        if (abandoned.aborted) armAfterLeaving()
        else abandoned.addEventListener('abort', armAfterLeaving, { once: true })
      }
      void work.then(release, release)
      return freedSlot
    },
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

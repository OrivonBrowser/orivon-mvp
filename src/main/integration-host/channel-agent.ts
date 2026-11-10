// What the channel of an AI agent's host does between the broker's yes and the router: the floors of `../agent-floor/`, which put a plan
// and a question to the person before a call goes on. Another host has no door, and none of this runs for it. No Electron.
import { fail } from '../../broker/errors.js'
import type { UseAuthorization, UseCall } from '../../broker/use-contracts.js'
import { untilEnded } from '../../broker/transport/dispatch/use.js'

/**
 * The floors of an AI agent, for a host the registry says is one (`../agent-floor/`). Absent for every other host, whose calls are not asked about.
 * `admit` resolves when a call may go on to the router and rejects with the person's refusal; `declare` is the member `agent.plan`.
 */
export interface ChannelAgentDoor {
  readonly declare: (steps: unknown, declaresUse: (code: string) => boolean, signal: AbortSignal) => Promise<void>
  readonly admit: (call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly signal: AbortSignal }) => Promise<void>
  /** A call the floors let through, before it goes on: what the agent asked, for the record of what it was shown (`../agent-floor/reads.ts`). */
  readonly asked?: (call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[] }) => void
  /** The answer the browser gave a call, which the agent is shown. Returns `value` as it was. */
  readonly heard?: <T>(call: { readonly code: string, readonly fn: string }, value: T) => T
}

/** A call the channel checked and took its place for, with the longest it may last from its start (`limitAt`). */
export interface AgentPrepared {
  readonly authorization: UseAuthorization
  readonly deadlineAt: number
  readonly limitAt: number
  readonly parentEnded: AbortSignal | undefined
  readonly routed: UseCall
}

export interface AgentSteps {
  /** Puts the call to the floors and returns the time the person took, which the function's own deadline does not count. Throws the refusal. */
  readonly ask: (call: { readonly code: string, readonly fn: string }, args: readonly unknown[], ends: ReadonlyArray<AbortSignal | undefined>, limitAt: number) => Promise<number>
  /** `ask` for a prepared call: a grant taken back meanwhile is `denied`, a refusal frees the place the call took, and the function's deadline runs from the answer within `limitAt`. */
  readonly after: <P extends AgentPrepared>(call: { readonly code: string, readonly fn: string }, prepared: P, stop?: AbortSignal) => Promise<P>
  /** The answer to a call of the agent, noted as shown to it; returns `value`. */
  readonly heard: <T>(call: { readonly code: string, readonly fn: string }, value: T) => T
}

export function createAgentSteps (door: ChannelAgentDoor | undefined, closing: AbortSignal, now: () => number): AgentSteps {
  async function ask (call: { readonly code: string, readonly fn: string }, args: readonly unknown[], ends: ReadonlyArray<AbortSignal | undefined>, limitAt: number): Promise<number> {
    if (door === undefined) return 0
    const started = now()
    await untilEnded(limitAt - started, [closing, ...ends], async (signal) => { await door.admit({ code: call.code, fn: call.fn, args, signal }) })
    return now() - started
  }
  return {
    ask,
    heard: (call, value) => door?.heard?.(call, value) ?? value,
    async after (call, prepared, stop) {
      if (door === undefined) return prepared
      const { authorization } = prepared
      let waited: number
      try {
        waited = await ask(call, prepared.routed.args, [authorization.signal, prepared.parentEnded, stop], prepared.limitAt)
      } catch (error) {
        authorization.release()
        if (!authorization.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
        throw error
      }
      door.asked?.({ code: call.code, fn: call.fn, args: prepared.routed.args })
      const deadlineAt = Math.min(prepared.limitAt, prepared.deadlineAt + waited)
      return { ...prepared, deadlineAt, routed: { ...prepared.routed, deadlineAt } }
    }
  }
}

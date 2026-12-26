// What the channel of an AI agent's host does between the broker's yes and the router: the floors of `../agent-floor/`, which put a plan
// and a question to the person before a call goes on, and the question about an address the agent composed. Another host has no door, and none of
// this runs for it, except that a call it makes inside an agent's call meets the second. No Electron.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { UseAuthorization, UseCall } from '../../broker/use-contracts.js'
import { untilEnded } from '../../broker/transport/dispatch/use.js'
import { measureClonedBytes } from '../../broker/transport/use-validation.js'
import { USE_LIMITS } from '../../contracts/index.js'
import type { AgentMode } from '../../contracts/index.js'
import type { FromIntegration } from '../../integrations/host-protocol.js'
import { failureOf } from './channel-streams.js'

/**
 * The floors of an AI agent, for a host the registry says is one (`../agent-floor/`). Absent for every other host, whose calls are not asked about.
 * `admit` resolves when a call may go on to the router and rejects with the person's refusal; `declare` is the member `agent.plan`.
 */
export interface ChannelAgentDoor {
  /** The mode the person has put the agent in, as it is now: the member `agent.mode`, which only reads it. */
  readonly mode: () => AgentMode
  readonly declare: (steps: unknown, declaresUse: (code: string) => boolean, signal: AbortSignal) => Promise<void>
  readonly admit: (call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly signal: AbortSignal }) => Promise<void>
  /**
   * A call made for this agent, by its own host or by one that works for it, after the floors: resolves when the call may go on (at once unless it sends out an
   * address the agent was never shown, `../agent-floor/reads.ts`), rejects with the person's refusal. It runs for whichever provider will answer.
   */
  readonly reads?: (call: { readonly caller: Principal, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly signal: AbortSignal }) => Promise<void>
  /** A call the floors let through, before it goes on: what the agent asked, for the record of what it was shown (`../agent-floor/reads.ts`). */
  readonly asked?: (call: { readonly code: string, readonly fn: string, readonly args: readonly unknown[] }) => void
  /** The answer the browser gave a call, which the agent is shown. Returns `value` as it was. */
  readonly heard?: <T>(call: { readonly code: string, readonly fn: string, readonly args?: readonly unknown[] }, value: T) => T
}

/** A call the channel checked and took its place for, with the longest it may last from its start (`limitAt`). */
export interface AgentPrepared {
  readonly authorization: UseAuthorization
  readonly deadlineAt: number
  readonly limitAt: number
  readonly parentEnded: AbortSignal | undefined
  /** Whose call this one is made inside, or undefined for a call of the host's own: told by `channel.ts`, the one file that names a chain. */
  readonly chainRoot: string | undefined
  readonly routed: UseCall
}

/** The door of the AI agent a principal is, or undefined when it is none: read at each call, as the registry says. */
export type AgentDoorOf = (principal: string) => ChannelAgentDoor | undefined

/** What a channel is given of the AI agents: its own door when its host is an agent's, and how to find the door of the agent a call is made for. */
export interface ChannelAgentDeps {
  /** Set only for the host of an AI agent. */
  readonly agent?: ChannelAgentDoor
  /** The door of the AI agent a principal is, for a call this host makes inside one of that agent's calls. */
  readonly agentOf?: AgentDoorOf
}

export interface AgentSteps {
  /** Puts the call to the floors and returns the time the person took, which the function's own deadline does not count. Throws the refusal. */
  readonly ask: (call: { readonly code: string, readonly fn: string }, args: readonly unknown[], ends: ReadonlyArray<AbortSignal | undefined>, limitAt: number) => Promise<number>
  /** `ask` for a prepared call: a grant taken back meanwhile is `denied`, a refusal frees the place the call took, and the function's deadline runs from the answer within `limitAt`. */
  readonly after: <P extends AgentPrepared>(call: { readonly code: string, readonly fn: string }, prepared: P, stop?: AbortSignal) => Promise<P>
  /** The answer to a call of the agent, noted as shown to it; returns `value`. */
  readonly heard: <T>(call: { readonly code: string, readonly fn: string, readonly args?: readonly unknown[] }, value: T) => T
}

export function createAgentSteps (caller: Principal, door: ChannelAgentDoor | undefined, agentOf: AgentDoorOf | undefined, closing: AbortSignal, now: () => number): AgentSteps {
  async function ask (call: { readonly code: string, readonly fn: string }, args: readonly unknown[], ends: ReadonlyArray<AbortSignal | undefined>, limitAt: number, reads?: ChannelAgentDoor['reads']): Promise<number> {
    if (door === undefined && reads === undefined) return 0
    const started = now()
    await untilEnded(limitAt - started, [closing, ...ends], async (signal) => {
      await door?.admit({ code: call.code, fn: call.fn, args, signal })
      await reads?.({ caller, code: call.code, fn: call.fn, args, signal })
    })
    return now() - started
  }
  /** The question about an address is the agent's whether it makes the call itself or a host works for it inside one of its calls (the chain's root). */
  const readsFor = (prepared: AgentPrepared): ChannelAgentDoor['reads'] =>
    door?.reads ?? (prepared.chainRoot === undefined ? undefined : agentOf?.(prepared.chainRoot)?.reads)
  return {
    ask,
    heard: (call, value) => door?.heard?.(call, value) ?? value,
    async after (call, prepared, stop) {
      const reads = readsFor(prepared)
      if (door === undefined && reads === undefined) return prepared
      const { authorization } = prepared
      let waited: number
      try {
        waited = await ask(call, prepared.routed.args, [authorization.signal, prepared.parentEnded, stop], prepared.limitAt, reads)
      } catch (error) {
        authorization.release()
        if (!authorization.stillGranted()) throw fail('denied', 'this code is not granted to this caller')
        throw error
      }
      door?.asked?.({ code: call.code, fn: call.fn, args: prepared.routed.args })
      const deadlineAt = Math.min(prepared.limitAt, prepared.deadlineAt + waited)
      return { ...prepared, deadlineAt, routed: { ...prepared.routed, deadlineAt } }
    }
  }
}

export interface AgentMembersDeps {
  readonly door: ChannelAgentDoor | undefined
  readonly strike: (reason: string) => void
  /** Ends when the channel closes. */
  readonly closing: AbortSignal
  readonly declaresUse: (code: string) => boolean
  /** Answers request `id` with a value or a failure. */
  readonly answer: (id: number, outcome: { readonly ok: true, readonly value: unknown } | ReturnType<typeof failureOf>) => void
  /** The request `id` is over: its place among those in flight is free. */
  readonly settled: (id: number) => void
}

export interface AgentMembers {
  readonly plan: (message: Extract<FromIntegration, { type: 'plan' }>) => Promise<void>
  readonly mode: (message: Extract<FromIntegration, { type: 'mode' }>) => void
}

/**
 * The requests only an AI agent's host makes: `plan`, which puts the plan to the person, and `mode`, which reads the person's choice and nothing more. Another
 * host has neither member, so a request of either from it is refused and counts against it.
 */
export function createAgentMembers (deps: AgentMembersDeps): AgentMembers {
  const { door } = deps
  function notAnAgent (what: string): Error {
    deps.strike(`${what} from a host that is not an AI agent's`)
    return fail('denied', 'this integration is not an AI agent')
  }
  return {
    async plan (message) {
      try {
        if (door === undefined) throw notAnAgent('a plan')
        if (measureClonedBytes(message.steps, USE_LIMITS.callPayloadBytes) === null) throw fail('invalid', 'the plan is not plain data within the size a call may have')
        await untilEnded(USE_LIMITS.maxCallMs, [deps.closing], async (signal) => { await door.declare(message.steps, deps.declaresUse, signal) })
        deps.answer(message.id, { ok: true, value: undefined })
      } catch (error) {
        deps.answer(message.id, failureOf(error))
      } finally {
        deps.settled(message.id)
      }
    },
    mode (message) {
      try {
        if (door === undefined) throw notAnAgent('a request for the mode')
        deps.answer(message.id, { ok: true, value: door.mode() })
      } catch (error) {
        deps.answer(message.id, failureOf(error))
      } finally {
        deps.settled(message.id)
      }
    }
  }
}

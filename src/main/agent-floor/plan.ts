// The plan an AI agent declares and the person accepts: what a plan may hold, how a declared one is read, which call it covers, and when it
// ends. Pure over a clock. A plan is the person's answer to "these steps", kept per agent; it is never the agent's say that a call is allowed.
import { AGENT_PLAN_LIMITS } from '../../contracts/index.js'
import { parseStandardCode } from '../../broker/policy/standard-code.js'
import type { Principal } from '../../broker/policy/principal.js'
import { isUsableName } from '../../standards/type-spec.js'
import { callViewOf } from '../../standards/call-view.js'
import type { StandardRegistryView } from '../../standards/registry.js'

/** How long an accepted plan stands. Provisional: practice tests with real tasks settle it. */
export const PLAN_VALID_MS = 10 * 60_000

/** One intended call: the module that defines the code, the function, and the agent's own reason (possibly empty for a call the agent never declared). */
export interface PlanStep {
  readonly code: string
  readonly fn: string
  readonly why: string
}

export type PlanRead =
  | { readonly ok: true, readonly steps: readonly PlanStep[] }
  | { readonly ok: false, readonly reason: string }

export type PlanView = Pick<StandardRegistryView, 'lookup' | 'describe' | 'functionsFor'>

/**
 * A declared plan read as steps: up to `AGENT_PLAN_LIMITS.steps` of them, each naming a code the agent declares in its `uses` and a function that code
 * defines, with a reason of text no longer than the limit. The same function twice is one step. Anything else is refused whole.
 */
export function readPlan (declared: unknown, view: PlanView, declaresUse: (code: string) => boolean): PlanRead {
  if (!Array.isArray(declared) || declared.length === 0 || declared.length > AGENT_PLAN_LIMITS.steps) return { ok: false, reason: `a plan has 1 to ${String(AGENT_PLAN_LIMITS.steps)} steps` }
  const steps: PlanStep[] = []
  for (const item of declared as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return { ok: false, reason: 'a step is an object' }
    const { code, fn, why, ...rest } = item as Record<string, unknown>
    if (Object.keys(rest).length > 0 || Object.getOwnPropertySymbols(item).length > 0) return { ok: false, reason: 'a step holds a code, a function and a reason' }
    if (typeof code !== 'string' || parseStandardCode(code) === null || !declaresUse(code)) return { ok: false, reason: 'a step names a code the agent declares' }
    if (!isUsableName(fn) || typeof why !== 'string' || [...why].length > AGENT_PLAN_LIMITS.whyChars) return { ok: false, reason: 'a step names a function and gives a reason of at most the limit' }
    const call = callViewOf(view, code, fn)
    if (call === null) return { ok: false, reason: 'a step names a function its code defines' }
    if (!steps.some((kept) => kept.code === call.moduleCode && kept.fn === fn)) steps.push({ code: call.moduleCode, fn, why })
  }
  return { ok: true, steps }
}

export interface AgentPlans {
  /** The steps `principal` has accepted and that have not ended; none for an agent with no plan or one that ran out. */
  accepted: (principal: Principal) => readonly PlanStep[]
  /** The accepted step that covers `fn` of the module `code`, or undefined. */
  covers: (principal: Principal, code: string, fn: string) => PlanStep | undefined
  /** The person accepted `steps`: they replace any plan before, and their time starts now. */
  accept: (principal: Principal, steps: readonly PlanStep[]) => void
  /** Ends the plan of `principal`. */
  end: (principal: Principal) => void
}

export function createAgentPlans (now: () => number, validMs: number = PLAN_VALID_MS): AgentPlans {
  const held = new Map<Principal, { readonly steps: readonly PlanStep[], readonly until: number }>()
  const current = (principal: Principal): readonly PlanStep[] => {
    const plan = held.get(principal)
    if (plan === undefined) return []
    if (now() >= plan.until) {
      held.delete(principal)
      return []
    }
    return plan.steps
  }
  return {
    accepted: current,
    covers (principal, code, fn) {
      return current(principal).find((step) => step.code === code && step.fn === fn)
    },
    accept (principal, steps) { held.set(principal, { steps: [...steps], until: now() + validMs }) },
    end (principal) { held.delete(principal) }
  }
}

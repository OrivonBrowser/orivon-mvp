// What an AI agent's host checks in the isolated world, for the two members only it has (integration-host-surface.ts).
import { AGENT_MODES, AGENT_PLAN_LIMITS } from '../contracts/index.js'
import type { AgentMode } from '../contracts/index.js'
import { toOrivonError } from './orivon-error.js'

/** The steps of a plan as plain data: each a code, a function and a reason of text, copied so nothing the page holds travels. */
export function planOf (steps: unknown): Array<{ code: string, fn: string, why: string }> {
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > AGENT_PLAN_LIMITS.steps) throw toOrivonError('invalid', { message: `a plan has 1 to ${String(AGENT_PLAN_LIMITS.steps)} steps` })
  return (steps as unknown[]).map((step) => {
    const given = typeof step === 'object' && step !== null && !Array.isArray(step) ? step as Record<string, unknown> : undefined
    const { code, fn, why } = given ?? {}
    if (given === undefined || Object.keys(given).length !== 3 || typeof code !== 'string' || typeof fn !== 'string' || typeof why !== 'string') throw toOrivonError('invalid', { message: 'a step holds a code, a function and a reason, all text' })
    return { code, fn, why }
  })
}

/** What the browser answered to a request for the agent's mode, when it is one of the four; anything else is no answer the page may be given. */
export const isAgentMode = (value: unknown): value is AgentMode => typeof value === 'string' && (AGENT_MODES as readonly string[]).includes(value)

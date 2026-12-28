import { describe, expect, it } from 'vitest'
import { AGENT_PLAN_LIMITS } from '../../../contracts/index.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { createAgentPlans, PLAN_VALID_MS, readPlan } from '../plan.js'

const registry = createOfficialRegistry()
const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'integration:https://other.example#helper'
const declares = (...codes: string[]) => (code: string): boolean => codes.includes(code)
const step = (code: string, fn: string, why = 'because') => ({ code, fn, why })

describe('readPlan', () => {
  const uses = declares('IPFS_0_1', 'ETH_NET_0_1')

  it('reads steps that name a declared code, a function it defines and a reason, and resolves the module', () => {
    const read = readPlan([step('IPFS_0_1', 'add', 'Keep the note'), step('ETH_NET_0_1', 'getBalance', '')], registry, uses)
    expect(read).toEqual({ ok: true, steps: [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep the note' }, { code: 'ETH_NET_0_1', fn: 'getBalance', why: '' }] })
  })

  it('counts the same function twice as one step', () => {
    const read = readPlan([step('IPFS_0_1', 'add', 'one'), step('IPFS_0_1', 'add', 'two')], registry, uses)
    expect(read.ok && read.steps).toEqual([{ code: 'IPFS_0_1', fn: 'add', why: 'one' }])
  })

  it('refuses no steps, more than the limit and a plan that is not a list', () => {
    expect(readPlan([], registry, uses).ok).toBe(false)
    expect(readPlan(Array.from({ length: AGENT_PLAN_LIMITS.steps + 1 }, () => step('IPFS_0_1', 'add')), registry, uses).ok).toBe(false)
    expect(readPlan(Array.from({ length: AGENT_PLAN_LIMITS.steps }, () => step('IPFS_0_1', 'add')), registry, uses).ok).toBe(true)
    expect(readPlan({ 0: step('IPFS_0_1', 'add'), length: 1 }, registry, uses).ok).toBe(false)
    expect(readPlan('add', registry, uses).ok).toBe(false)
    expect(readPlan(null, registry, uses).ok).toBe(false)
  })

  it('refuses a code the agent does not declare, a function the code lacks and a name that reaches a prototype', () => {
    expect(readPlan([step('SWARM_0_2', 'upload')], registry, uses).ok).toBe(false)
    expect(readPlan([step('IPFS_0_1', 'nothing')], registry, uses).ok).toBe(false)
    expect(readPlan([step('IPFS_0_1', 'constructor')], registry, uses).ok).toBe(false)
    expect(readPlan([step('IPFS_0_1', '__proto__')], registry, uses).ok).toBe(false)
    expect(readPlan([step('not a code', 'add')], registry, declares('not a code')).ok).toBe(false)
  })

  it('refuses a reason that is not text, or is longer than the limit, and a step with a field it does not have', () => {
    expect(readPlan([{ code: 'IPFS_0_1', fn: 'add', why: 7 }], registry, uses).ok).toBe(false)
    expect(readPlan([{ code: 'IPFS_0_1', fn: 'add' }], registry, uses).ok).toBe(false)
    expect(readPlan([step('IPFS_0_1', 'add', 'x'.repeat(AGENT_PLAN_LIMITS.whyChars + 1))], registry, uses).ok).toBe(false)
    expect(readPlan([step('IPFS_0_1', 'add', 'x'.repeat(AGENT_PLAN_LIMITS.whyChars))], registry, uses).ok).toBe(true)
    expect(readPlan([{ ...step('IPFS_0_1', 'add'), approved: true }], registry, uses).ok).toBe(false)
  })
})

describe('the accepted plan', () => {
  it('covers a call it lists and no other', () => {
    let time = 1000
    const plans = createAgentPlans(() => time)
    plans.accept(AGENT, [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep it' }])
    expect(plans.covers(AGENT, 'IPFS_0_1', 'add')).toEqual({ code: 'IPFS_0_1', fn: 'add', why: 'Keep it' })
    expect(plans.covers(AGENT, 'IPFS_0_1', 'pin')).toBeUndefined()
    expect(plans.covers(AGENT, 'SWARM_0_2', 'add')).toBeUndefined()
    expect(plans.covers(OTHER, 'IPFS_0_1', 'add')).toBeUndefined()
    time += 1
    expect(plans.covers(AGENT, 'IPFS_0_1', 'add')).toBeDefined()
  })

  it('ends when its time is up, to the millisecond', () => {
    let time = 5_000
    const plans = createAgentPlans(() => time)
    plans.accept(AGENT, [{ code: 'IPFS_0_1', fn: 'add', why: '' }])
    time += PLAN_VALID_MS - 1
    expect(plans.covers(AGENT, 'IPFS_0_1', 'add')).toBeDefined()
    time += 1
    expect(plans.covers(AGENT, 'IPFS_0_1', 'add')).toBeUndefined()
    expect(plans.accepted(AGENT)).toEqual([])
  })

  it('is replaced by the next plan the person accepts, and its time starts again', () => {
    let time = 0
    const plans = createAgentPlans(() => time)
    plans.accept(AGENT, [{ code: 'IPFS_0_1', fn: 'add', why: '' }])
    time += PLAN_VALID_MS - 10
    plans.accept(AGENT, [{ code: 'IPFS_0_1', fn: 'pin', why: '' }])
    expect(plans.covers(AGENT, 'IPFS_0_1', 'add')).toBeUndefined()
    time += 100
    expect(plans.covers(AGENT, 'IPFS_0_1', 'pin')).toBeDefined()
  })

  it('ends at once when the person stops the agent, and only that agent\'s', () => {
    const plans = createAgentPlans(() => 0)
    plans.accept(AGENT, [{ code: 'IPFS_0_1', fn: 'add', why: '' }])
    plans.accept(OTHER, [{ code: 'IPFS_0_1', fn: 'add', why: '' }])
    plans.end(AGENT)
    expect(plans.covers(AGENT, 'IPFS_0_1', 'add')).toBeUndefined()
    expect(plans.covers(OTHER, 'IPFS_0_1', 'add')).toBeDefined()
  })

  it('does not follow a function name that reaches a prototype', () => {
    const plans = createAgentPlans(() => 0)
    plans.accept(AGENT, [{ code: 'IPFS_0_1', fn: 'add', why: '' }])
    expect(plans.covers(AGENT, 'IPFS_0_1', 'constructor')).toBeUndefined()
    expect(plans.covers(AGENT, '__proto__', 'add')).toBeUndefined()
  })
})

// The `plan` group of ETH_0_1: storage the person confirms once, which any caller given the group may ask and the browser alone answers. What the wallet does with it is
// proven in src/main/wallet/tests/plan-call.test.ts; this file holds what the module says.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()

describe('ETH_0_1 plan', () => {
  it('has a plan group that any caller may be granted and the browser alone answers, kept by the PLAN profile', () => {
    expect(registry.isBrowserOnly('ETH_0_1', 'plan')).toBe(false)
    expect(registry.isCoreAnswered('ETH_0_1', 'plan')).toBe(true)
    expect([...registry.functionsFor('ETH_0_1', ['plan'])].sort()).toEqual(['planCancel', 'planStatus', 'sendPlan'])
    expect([...registry.groupsFor('ETH_0_1_PLAN')]).toEqual(['plan'])
    expect(registry.riskOf('ETH_0_1', 'plan')).toBe(registry.riskOf('ETH_0_1', 'sign'))
    expect([...registry.functionsFor('ETH_0_1_PLAN')].sort()).toEqual(['planCancel', 'planStatus', 'sendPlan'])
  })

  it('sends a plan through an Account with no deadline of the browser\'s, the person\'s confirmation being what the call waits for, and reads or stops one under a short deadline', () => {
    const functions = OFFICIAL_MODULES.find((module) => module.code === 'ETH_0_1')?.functions ?? {}
    expect(functions['sendPlan']?.effect).toBe('account')
    expect(functions['sendPlan']).not.toHaveProperty('deadlineMs')
    for (const name of ['planStatus', 'planCancel']) {
      expect(functions[name]?.effect, name).toBe('local')
      expect(functions[name]?.deadlineMs, name).toBeGreaterThan(0)
    }
  })

  it('takes at most 256 transactions of a destination, optional data and a gas limit, and no value, nonce, fee or sender', () => {
    const step = { to: '0x914d7fec6aac8cd542e72bca78b30650d45643d7', data: new Uint8Array(10), gas: 90_000 }
    const check = (steps: unknown, chainId: unknown = 1): boolean => registry.checkCall('ETH_0_1', 'sendPlan', [{ chainId, steps }]).ok
    expect(check([step])).toBe(true)
    expect(check([{ to: step.to, gas: 21_000 }])).toBe(true)
    expect(check(Array.from({ length: 256 }, () => step))).toBe(true)
    expect(check(Array.from({ length: 257 }, () => step))).toBe(false)
    expect(check([{ ...step, gas: 20_999 }])).toBe(false)
    expect(check([{ ...step, value: '0x1' }])).toBe(false)
    expect(check([{ ...step, nonce: 5 }])).toBe(false)
    expect(check([{ ...step, data: new Uint8Array(65_537) }])).toBe(false)
    expect(check([step], 0)).toBe(false)
  })

  it('answers a plan as it answers a series, an id and the state of each step, with no field a signed transaction could be put in', () => {
    const progress = { id: 'p1', state: 'sending', chainId: 1, steps: [{ state: 'waiting', hash: null, block: null, cost: null, reason: null, check: null, error: null }] }
    expect(registry.checkResult('ETH_0_1', 'sendPlan', progress).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'sendPlan', { ...progress, steps: Array.from({ length: 256 }, () => progress.steps[0]) }).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'sendPlan', { ...progress, steps: Array.from({ length: 257 }, () => progress.steps[0]) }).ok).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'sendPlan', { ...progress, signed: new Uint8Array(4) }).ok).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'planStatus', null).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'planCancel', true).ok).toBe(true)
  })
})

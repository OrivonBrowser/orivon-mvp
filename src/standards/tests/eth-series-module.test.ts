import { describe, expect, it } from 'vitest'
import { runConformance } from '../conformance.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'

const registry = createOfficialRegistry()
const byCode = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)

describe('ETH_0_1 series group', () => {
  const address = '0x914d7fec6aac8cd542e72bca78b30650d45643d7'
  const step = { to: address, data: new Uint8Array(4), value: '0x0', gas: 90_000, label: 'Approve', checks: [{ to: address, data: new Uint8Array(4), result: new Uint8Array(32) }] }
  const series = { chainId: 1, title: 'Register a name', steps: [step] }
  const send = (value: unknown): boolean => registry.checkCall('ETH_0_1', 'sendSeries', [value]).ok
  const progressStep = { state: 'mined', hash: `0x${'ab'.repeat(32)}`, block: 19_000_000, cost: '0x2386f26fc10000', reason: null, check: null, error: null }
  const progress = { id: 'a1', state: 'sending', chainId: 1, steps: [progressStep] }
  const group = byCode('ETH_0_1')?.groups['series']
  const functions = ['sendSeries', 'seriesCancel', 'seriesStatus']

  it('is a write group of risk 8 that the browser answers by itself and a site may be given', () => {
    expect(group).toMatchObject({ section: 'write', risk: 8, coreAnswered: true })
    expect(group?.browserOnly).toBeUndefined()
    expect(registry.isCoreAnswered('ETH_0_1', 'series')).toBe(true)
    for (const other of ['addresses', 'sign', 'plan']) expect(registry.isCoreAnswered('ETH_0_1', other), other).toBe(false)
    expect(registry.isBrowserOnly('ETH_0_1', 'series')).toBe(false)
    expect(registry.riskOf('ETH_0_1', 'series')).toBe(8)
    expect([...registry.functionsFor('ETH_0_1', ['series'])].sort()).toEqual(functions)
    for (const fn of functions) expect(byCode('ETH_0_1')?.functions[fn]?.group, fn).toBe('series')
  })

  it('asks the person on every call of sendSeries, and answers the other two from what the browser keeps', () => {
    const module = byCode('ETH_0_1')
    expect(module?.functions['sendSeries']).toMatchObject({ effect: 'account' })
    expect(module?.functions['sendSeries']).not.toHaveProperty('deadlineMs')
    expect(module?.functions['seriesStatus']).toMatchObject({ deadlineMs: 10_000, effect: 'local' })
    expect(module?.functions['seriesCancel']).toMatchObject({ deadlineMs: 10_000, effect: 'local' })
    expect(registry.needsConfirmation('ETH_0_1', 'sendSeries')).toBe(true)
  })

  it('takes at most eight steps, each a destination, and never a nonce, a fee or a sender', () => {
    expect(send(series)).toBe(true)
    expect(send({ chainId: 1, steps: [{ to: address }] })).toBe(true)
    expect(send({ chainId: 1, steps: Array.from({ length: 8 }, () => step) })).toBe(true)
    expect(send({ chainId: 1, steps: Array.from({ length: 9 }, () => step) })).toBe(false)
    expect(send({ chainId: 1, steps: [{ data: new Uint8Array(4) }] })).toBe(false)
    expect(send({ steps: [step] })).toBe(false)
    expect(send({ chainId: 0, steps: [step] })).toBe(false)
    for (const extra of [{ nonce: 5 }, { maxFeePerGas: '0x1' }, { gasPrice: '0x1' }, { from: address }, { chainId: 1 }]) {
      expect(send({ chainId: 1, steps: [{ ...step, ...extra }] }), JSON.stringify(extra)).toBe(false)
    }
    expect(send({ ...series, nonce: 5 })).toBe(false)
  })

  it('bounds a gas limit, the data of a step, and the words of the site', () => {
    expect(send({ chainId: 1, steps: [{ ...step, gas: 21_000 }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, gas: 30_000_000 }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, gas: 20_999 }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, gas: 30_000_001 }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, data: new Uint8Array(65_536) }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, data: new Uint8Array(65_537) }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, to: `0x${'a'.repeat(41)}` }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, value: `0x${'1'.repeat(65)}` }] })).toBe(false)
    expect(send({ ...series, title: 'x'.repeat(80) })).toBe(true)
    expect(send({ ...series, title: 'x'.repeat(81) })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, label: 'x'.repeat(80) }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, label: 'x'.repeat(81) }] })).toBe(false)
  })

  it('takes at most four conditions of a step, each a destination, a call of at most 4096 bytes and the exact bytes it must answer', () => {
    const check = step.checks[0]
    expect(send({ chainId: 1, steps: [{ ...step, checks: Array.from({ length: 4 }, () => check) }] })).toBe(true)
    expect(send({ chainId: 1, steps: [{ ...step, checks: Array.from({ length: 5 }, () => check) }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ ...check, data: new Uint8Array(4_097) }] }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ ...check, result: new Uint8Array(4_097) }] }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ to: address, data: new Uint8Array(4) }] }] })).toBe(false)
    expect(send({ chainId: 1, steps: [{ ...step, checks: [{ ...check, from: address }] }] })).toBe(false)
  })

  it('answers an id and the state of each step with its hash, block and cost, and no field that could carry a signed transaction', () => {
    const result = (value: unknown): boolean => registry.checkResult('ETH_0_1', 'sendSeries', value).ok
    expect(result(progress)).toBe(true)
    expect(result({ ...progress, steps: [{ ...progressStep, state: 'failed', hash: null, block: null, cost: null, reason: 'check-failed', check: 3, error: 'a condition no longer held' }] })).toBe(true)
    expect(result({ ...progress, steps: Array.from({ length: 8 }, () => progressStep) })).toBe(true)
    expect(result({ ...progress, steps: Array.from({ length: 9 }, () => progressStep) })).toBe(false)
    for (const state of ['sending', 'done', 'failed', 'cancelled', 'stopping']) expect(result({ ...progress, state }), state).toBe(true)
    for (const state of ['awaiting-confirmation', 'nothing-to-send']) expect(result({ ...progress, state }), state).toBe(false)
    for (const state of ['waiting', 'sent', 'mined', 'failed', 'skipped']) expect(result({ ...progress, steps: [{ ...progressStep, state }] }), state).toBe(true)
    for (const reason of ['reverted', 'check-failed', 'check-unreadable', 'not-mined', 'replaced', 'refused', 'unanswered', 'network-changed', 'revoked']) {
      expect(result({ ...progress, steps: [{ ...progressStep, reason }] }), reason).toBe(true)
    }
    expect(result({ ...progress, steps: [{ ...progressStep, reason: 'unknown' }] })).toBe(false)
    expect(result({ ...progress, steps: [{ ...progressStep, check: 4 }] })).toBe(false)
    expect(result({ ...progress, steps: [{ ...progressStep, signed: new Uint8Array(100) }] })).toBe(false)
    expect(result({ ...progress, signed: [new Uint8Array(100)] })).toBe(false)
    expect(result(new Uint8Array(100))).toBe(false)
    expect(result(null)).toBe(false)
  })

  it('answers seriesStatus with the record or null, and seriesCancel with whether anything was stopped', () => {
    expect(registry.checkCall('ETH_0_1', 'seriesStatus', ['a1']).ok).toBe(true)
    expect(registry.checkCall('ETH_0_1', 'seriesStatus', ['x'.repeat(65)]).ok).toBe(false)
    expect(registry.checkCall('ETH_0_1', 'seriesCancel', ['a1']).ok).toBe(true)
    expect(registry.checkCall('ETH_0_1', 'seriesCancel', [1]).ok).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'seriesStatus', progress).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'seriesStatus', null).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'seriesStatus', 'a1').ok).toBe(false)
    expect(registry.checkResult('ETH_0_1', 'seriesCancel', true).ok).toBe(true)
    expect(registry.checkResult('ETH_0_1', 'seriesCancel', null).ok).toBe(false)
  })

  it('states its behaviour in vectors that need no node: no step and another chain are invalid, an unknown id has no record and nothing to stop', () => {
    const vectors = byCode('ETH_0_1')?.behaviour.vectors.filter((vector) => functions.includes(vector.fn)) ?? []
    expect(vectors).toEqual([
      { fn: 'sendSeries', args: [{ chainId: 1, steps: [] }], expect: { kind: 'error', code: 'invalid' } },
      { fn: 'sendSeries', args: [{ chainId: 5, steps: [{ to: '0x3535353535353535353535353535353535353535' }] }], expect: { kind: 'error', code: 'invalid' } },
      { fn: 'seriesStatus', args: ['0'], expect: { kind: 'equals', value: null } },
      { fn: 'seriesCancel', args: ['0'], expect: { kind: 'equals', value: false } }
    ])
  })

  it('tells what a person is shown and what ends a series, in the behaviour text', () => {
    const text = byCode('ETH_0_1')?.behaviour.text ?? ''
    for (const phrase of ['sendSeries', 'seriesStatus', 'seriesCancel', 'all or none', 'status 1', 'never a signed transaction', 'an hour', 'give gas']) {
      expect(text, phrase).toContain(phrase)
    }
  })

  it('is skipped by a run that holds an implementation to the vectors: the browser answers it', async () => {
    const module = byCode('ETH_0_1')
    if (module === undefined) throw new Error('ETH_0_1 is not an official module')
    const asked: string[] = []
    const report = await runConformance(module, async (fn) => { asked.push(fn); throw Object.assign(new Error('refused'), { code: 'invalid' }) })
    expect(asked.filter((fn) => functions.includes(fn))).toEqual([])
    expect(report.skipped).toBeGreaterThanOrEqual(4)
  })
})

import { describe, expect, it } from 'vitest'
import { runConformance, type ConformanceInvoke } from '../conformance.js'
import type { StandardModule } from '../module-format.js'
import { OFFICIAL_MODULES } from '../official/index.js'
import { moduleJson } from './module-fixture.js'

class Coded extends Error {
  constructor (readonly code: string) { super(code) }
}

function moduleWith (vectors: unknown[]): StandardModule {
  const module = moduleJson()
  module.behaviour.vectors = vectors
  return module as StandardModule
}

const good: ConformanceInvoke = async (fn, args) => {
  if (fn === 'getBlockHeight') return 840000
  if (fn === 'getUTXOs') {
    if (!(args[0] instanceof Uint8Array)) throw new Coded('invalid')
    return [{ txid: 'ab', index: 0, sats: 5 }]
  }
  throw new Coded('unavailable')
}

describe('runConformance', () => {
  it('skips live vectors by default and runs the rest', async () => {
    const report = await runConformance(moduleJson() as StandardModule, good)
    expect(report).toEqual({ passed: 1, answered: 0, ran: 1, skipped: 1, failed: [] })
  })

  it('runs live vectors when asked', async () => {
    const report = await runConformance(moduleJson() as StandardModule, good, { includeLive: true })
    expect(report).toEqual({ passed: 2, answered: 1, ran: 2, skipped: 0, failed: [] })
  })

  it('hands bytes to the implementation for a hexadecimal vector argument', async () => {
    let seen: unknown
    const module = moduleWith([{ fn: 'getUTXOs', args: ['76a914'], expect: { kind: 'shape' } }])
    await runConformance(module, async (_fn, args) => { seen = args[0]; return [] })
    expect(seen).toEqual(Uint8Array.from([0x76, 0xa9, 0x14]))
  })

  it('never hands the implementation arguments the core would refuse: a bad-argument vector passes on the core\'s own refusal', async () => {
    let called = false
    const module = moduleWith([{ fn: 'getUTXOs', args: ['not hex'], expect: { kind: 'error', code: 'invalid' } }])
    const report = await runConformance(module, async () => { called = true; return [] })
    expect(called).toBe(false)
    expect(report).toEqual({ passed: 1, answered: 0, ran: 1, skipped: 0, failed: [] })
  })

  it('fails a vector whose arguments break the shape unless it expects invalid', async () => {
    let called = false
    const invoke: ConformanceInvoke = async () => { called = true; return [] }
    const equals = moduleWith([{ fn: 'getUTXOs', args: ['not hex'], expect: { kind: 'equals', value: [] } }])
    expect((await runConformance(equals, invoke)).failed[0]?.reason).toContain("the vector's arguments break the declared shape")
    const denied = moduleWith([{ fn: 'getUTXOs', args: ['not hex'], expect: { kind: 'error', code: 'denied' } }])
    expect((await runConformance(denied, invoke)).failed).toHaveLength(1)
    expect(called).toBe(false)
  })

  it('runs a vector that leaves out an optional trailing argument', async () => {
    const module = moduleJson()
    module.functions.getUTXOs.args.push({ name: 'limit', type: { kind: 'integer', min: 0, max: 100 }, optional: true })
    module.behaviour.vectors = [
      { fn: 'getUTXOs', args: ['00'], expect: { kind: 'shape' } },
      { fn: 'getUTXOs', args: ['00', 5], expect: { kind: 'shape' } }
    ]
    const seen: number[] = []
    const report = await runConformance(module as StandardModule, async (_fn, args) => { seen.push(args.length); return [] })
    expect(seen).toEqual([1, 2])
    expect(report).toMatchObject({ passed: 2, failed: [] })
  })

  it('counts a call that does not settle by the function\'s deadline as rejected with timeout', async () => {
    const waits: number[] = []
    let fire: () => void = () => {}
    const timer = (callback: () => void, ms: number): (() => void) => { waits.push(ms); fire = callback; return () => {} }
    const hang: ConformanceInvoke = () => new Promise(() => {})
    const expectsAnswer = moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'shape' } }])
    const pending = runConformance(expectsAnswer, hang, { timer })
    await Promise.resolve()
    fire()
    expect((await pending).failed).toEqual([{ fn: 'getBlockHeight', reason: 'rejected with timeout, expected an answer' }])
    expect(waits).toEqual([10000])
    const expectsTimeout = moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'error', code: 'timeout' } }])
    const second = runConformance(expectsTimeout, hang, { timer })
    await Promise.resolve()
    fire()
    expect((await second).failed).toEqual([])
  })

  it('cancels the timer when the call settles', async () => {
    let cancelled = 0
    const timer = (): (() => void) => () => { cancelled += 1 }
    await runConformance(moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'shape' } }]), good, { timer })
    expect(cancelled).toBe(1)
  })

  it('passes an equals vector on the same value whatever the key order, with bytes read as hexadecimal', async () => {
    const module = moduleJson()
    module.functions.getUTXOs.result = { kind: 'object', fields: { b: { kind: 'bytes', maxBytes: 4 }, a: { kind: 'integer', min: 0, max: 9 } } }
    module.behaviour.vectors = [{ fn: 'getUTXOs', args: ['00'], expect: { kind: 'equals', value: { a: 1, b: '0aff' } } }]
    const report = await runConformance(module as StandardModule, async () => ({ b: Uint8Array.from([0x0a, 0xff]), a: 1 }))
    expect(report).toMatchObject({ passed: 1, ran: 1, failed: [] })
  })

  it('fails an equals vector on another value', async () => {
    const module = moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 1 } }])
    const report = await runConformance(module, good)
    expect(report.failed).toEqual([{ fn: 'getBlockHeight', reason: 'answered 840000, expected 1' }])
    expect(report.passed).toBe(0)
  })

  it('fails an answer that breaks the declared shape, even for an equals vector', async () => {
    const module = moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 'tall' } }])
    const report = await runConformance(module, async () => 'tall')
    expect(report.failed[0]?.reason).toContain('declared shape')
  })

  it('fails a shape vector on a wrong type', async () => {
    const module = moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'shape' } }])
    expect((await runConformance(module, async () => 'tall')).failed).toHaveLength(1)
  })

  it('passes an error vector only for the named code', async () => {
    const module = moduleWith([{ fn: 'getUTXOs', args: ['00'], expect: { kind: 'error', code: 'invalid' } }])
    expect((await runConformance(module, async () => { throw new Coded('invalid') })).failed).toEqual([])
    expect((await runConformance(module, async () => { throw new Coded('denied') })).failed[0]?.reason).toBe('rejected with denied, expected invalid')
    expect((await runConformance(module, async () => { throw new Error('plain') })).failed[0]?.reason).toBe('rejected with an error, expected invalid')
    expect((await runConformance(module, async () => [])).failed[0]?.reason).toBe('answered, expected invalid')
  })

  it('fails a vector whose call rejects when an answer was expected', async () => {
    const module = moduleWith([{ fn: 'getBlockHeight', args: [], expect: { kind: 'shape' } }])
    const report = await runConformance(module, async () => { throw new Coded('timeout') })
    expect(report.failed).toEqual([{ fn: 'getBlockHeight', reason: 'rejected with timeout, expected an answer' }])
  })

  it('skips the vectors of a core-answered group', async () => {
    const module = moduleJson()
    module.groups.read.coreAnswered = true
    module.behaviour.vectors = [
      { fn: 'getBlockHeight', args: [], expect: { kind: 'shape' } },
      { fn: 'broadcastTransaction', args: ['00'], expect: { kind: 'error', code: 'unavailable' } }
    ]
    const calls: string[] = []
    const report = await runConformance(module as StandardModule, async (fn) => { calls.push(fn); throw new Coded('unavailable') })
    expect(calls).toEqual(['broadcastTransaction'])
    expect(report).toEqual({ passed: 1, answered: 0, ran: 1, skipped: 1, failed: [] })
  })

  it('skips every vector of a core-answered module', async () => {
    const module = moduleJson()
    module.coreAnswered = true
    const report = await runConformance(module as StandardModule, async () => { throw new Error('must not be called') })
    expect(report).toEqual({ passed: 0, answered: 0, ran: 0, skipped: 2, failed: [] })
  })

  it('counts a vector naming a function the module lacks as failed', async () => {
    const module = moduleWith([{ fn: 'constructor', args: [], expect: { kind: 'shape' } }])
    const report = await runConformance(module, good)
    expect(report).toMatchObject({ ran: 1, passed: 0, failed: [{ fn: 'constructor' }] })
  })

  it('counts as answered only a passed vector that expected a value or a shape', async () => {
    const module = moduleWith([
      { fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 840000 } },
      { fn: 'getUTXOs', args: ['76a914'], expect: { kind: 'shape' } },
      { fn: 'getUTXOs', args: ['not hex'], expect: { kind: 'error', code: 'invalid' } },
      { fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 1 } }
    ])
    const report = await runConformance(module, good)
    expect(report).toMatchObject({ ran: 4, passed: 3, answered: 2 })
  })

  it('reports every failing vector', async () => {
    const module = moduleWith([
      { fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 1 } },
      { fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 2 } },
      { fn: 'getBlockHeight', args: [], expect: { kind: 'equals', value: 840000 } }
    ])
    const report = await runConformance(module, good)
    expect(report).toMatchObject({ ran: 3, passed: 1 })
    expect(report.failed).toHaveLength(2)
  })
})

describe('runConformance for a profile', () => {
  const eth = OFFICIAL_MODULES.find((module) => module.code === 'ETH_NET_0_1') as StandardModule
  const refusing: ConformanceInvoke = async (fn) => { throw new Coded(fn === 'getLogs' ? 'limit' : 'invalid') }

  it('runs the vectors of the groups it is given and counts none of the others', async () => {
    const asked: string[] = []
    const report = await runConformance(eth, async (fn, args) => { asked.push(fn); return await refusing(fn, args) }, { groups: ['read'] })
    // The three vectors of the form of an amount are refused by the shape check and never reach the implementation.
    expect(asked).toEqual(['getBalance', 'getLogs'])
    expect(report).toEqual({ passed: 5, answered: 0, ran: 5, skipped: 4, failed: [] })
  })

  it('runs every vector of a module when it is given every group, or none', async () => {
    expect(await runConformance(eth, refusing, { groups: ['read', 'broadcast'] })).toMatchObject({ passed: 6, ran: 6, skipped: 4 })
    expect(await runConformance(eth, refusing)).toMatchObject({ passed: 6, ran: 6, skipped: 4 })
  })

  it('does not count a vector of a group the implementation never claimed, so a node that answers a read only is not failed for a send', async () => {
    const readOnly: ConformanceInvoke = async (fn) => {
      if (fn === 'sendRawTransaction') return `0x${'11'.repeat(32)}`
      throw new Coded(fn === 'getLogs' ? 'limit' : 'invalid')
    }
    expect((await runConformance(eth, readOnly, { groups: ['read'] })).failed).toEqual([])
    expect((await runConformance(eth, readOnly)).failed).toEqual([{ fn: 'sendRawTransaction', reason: 'answered, expected invalid' }])
  })
})

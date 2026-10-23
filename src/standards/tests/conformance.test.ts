import { describe, expect, it } from 'vitest'
import { runConformance, type ConformanceInvoke } from '../conformance.js'
import type { StandardModule } from '../module-format.js'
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
    expect(report).toEqual({ passed: 1, ran: 1, skipped: 1, failed: [] })
  })

  it('runs live vectors when asked', async () => {
    const report = await runConformance(moduleJson() as StandardModule, good, { includeLive: true })
    expect(report).toEqual({ passed: 2, ran: 2, skipped: 0, failed: [] })
  })

  it('hands bytes to the implementation for a hexadecimal vector argument', async () => {
    let seen: unknown
    const module = moduleWith([{ fn: 'getUTXOs', args: ['76a914'], expect: { kind: 'shape' } }])
    await runConformance(module, async (_fn, args) => { seen = args[0]; return [] })
    expect(seen).toEqual(Uint8Array.from([0x76, 0xa9, 0x14]))
  })

  it('leaves an argument that is not hexadecimal as written, so a bad-argument vector can reach the implementation', async () => {
    let seen: unknown
    const module = moduleWith([{ fn: 'getUTXOs', args: ['not hex'], expect: { kind: 'error', code: 'invalid' } }])
    const report = await runConformance(module, async (_fn, args) => { seen = args[0]; throw new Coded('invalid') })
    expect(seen).toBe('not hex')
    expect(report.failed).toEqual([])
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
    expect(report).toEqual({ passed: 1, ran: 1, skipped: 1, failed: [] })
  })

  it('skips every vector of a core-answered module', async () => {
    const module = moduleJson()
    module.coreAnswered = true
    const report = await runConformance(module as StandardModule, async () => { throw new Error('must not be called') })
    expect(report).toEqual({ passed: 0, ran: 0, skipped: 2, failed: [] })
  })

  it('counts a vector naming a function the module lacks as failed', async () => {
    const module = moduleWith([{ fn: 'constructor', args: [], expect: { kind: 'shape' } }])
    const report = await runConformance(module, good)
    expect(report).toMatchObject({ ran: 1, passed: 0, failed: [{ fn: 'constructor' }] })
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

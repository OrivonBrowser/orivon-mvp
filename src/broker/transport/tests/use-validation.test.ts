import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { answerRuleBroken, isUseCallParams, isUseCancelParams, isUseRequestParams, measureClonedBytes } from '../use-validation.js'

describe('isUseRequestParams', () => {
  it('accepts one to eight codes of the grammar, with or without groups', () => {
    expect(isUseRequestParams({ codes: ['BTC_0_1'] })).toBe(true)
    expect(isUseRequestParams({ codes: ['BTC_NET_0_1_READONLY', 'TRADE_0_1@bisq.eth'], groups: ['read'] })).toBe(true)
    expect(isUseRequestParams({ codes: Array.from({ length: USE_LIMITS.codesPerCall }, () => 'BTC_0_1') })).toBe(true)
  })

  it('refuses no codes, too many, a malformed code and a code over 96 characters', () => {
    expect(isUseRequestParams({ codes: [] })).toBe(false)
    expect(isUseRequestParams({ codes: Array.from({ length: USE_LIMITS.codesPerCall + 1 }, () => 'BTC_0_1') })).toBe(false)
    expect(isUseRequestParams({ codes: ['btc_0_1'] })).toBe(false)
    expect(isUseRequestParams({ codes: ['BTC_0_1@' + 'a'.repeat(96)] })).toBe(false)
    expect(isUseRequestParams({ codes: [7] })).toBe(false)
  })

  it('refuses a payload that is not an object with an array of codes', () => {
    for (const payload of [null, undefined, 'BTC_0_1', [], {}, { codes: 'BTC_0_1' }, { codes: { length: 1, 0: 'BTC_0_1' } }]) {
      expect(isUseRequestParams(payload)).toBe(false)
    }
  })

  it('bounds the groups: at most sixteen, each a group id', () => {
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: Array.from({ length: 16 }, () => 'read') })).toBe(true)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: Array.from({ length: 17 }, () => 'read') })).toBe(false)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: [] })).toBe(false)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: ['Read'] })).toBe(false)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: ['a'.repeat(33)] })).toBe(false)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: 'read' })).toBe(false)
  })

  it('takes the one flag that asks nothing: ask false, and no other value of it', () => {
    expect(isUseRequestParams({ codes: ['BTC_0_1'], ask: false })).toBe(true)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], groups: ['read'], ask: false })).toBe(true)
    for (const ask of [true, 0, 'false', null, undefined]) expect(isUseRequestParams({ codes: ['BTC_0_1'], ask })).toBe(false)
  })

  it('takes no field that names an origin or a deadline: an extra field is refused', () => {
    expect(isUseRequestParams({ codes: ['BTC_0_1'], origin: 'https://evil.example' })).toBe(false)
    expect(isUseRequestParams({ codes: ['BTC_0_1'], deadlineAt: 1 })).toBe(false)
  })
})

describe('isUseCallParams', () => {
  const call = { code: 'IPFS_0_1', fn: 'get', args: ['bafy'] }

  it('accepts a code, a usable function name and up to sixteen arguments', () => {
    expect(isUseCallParams(call)).toBe(true)
    expect(isUseCallParams({ ...call, args: [] })).toBe(true)
    expect(isUseCallParams({ ...call, args: Array.from({ length: 16 }, () => 1) })).toBe(true)
  })

  it('refuses a malformed code, a reserved or odd function name, and a non-array argument list', () => {
    for (const bad of [{ code: 'x' }, { fn: 'then' }, { fn: '__proto__' }, { fn: 'a b' }, { fn: '' }, { fn: 7 }, { args: 'x' }, { args: {} }, { args: null }]) {
      expect(isUseCallParams({ ...call, ...bad })).toBe(false)
    }
  })

  it('refuses more than sixteen arguments', () => {
    expect(isUseCallParams({ ...call, args: Array.from({ length: 17 }, () => 1) })).toBe(false)
  })

  it('refuses a field the page has no business setting: a deadline, an origin, a caller', () => {
    for (const extra of [{ deadlineMs: 1 }, { deadlineAt: 1 }, { origin: 'https://x.example' }, { caller: 'internal:browser' }, { timeoutMs: 1 }]) {
      expect(isUseCallParams({ ...call, ...extra })).toBe(false)
    }
  })

  it('refuses arguments past the payload budget, however they are packed', () => {
    expect(isUseCallParams({ ...call, args: [new Uint8Array(USE_LIMITS.callPayloadBytes + 1)] })).toBe(false)
    expect(isUseCallParams({ ...call, args: ['x'.repeat(USE_LIMITS.callPayloadBytes + 1)] })).toBe(false)
    expect(isUseCallParams({ ...call, args: [new Uint8Array(USE_LIMITS.callPayloadBytes)] })).toBe(true)
  })

  it('refuses a small view over a buffer past the budget, because a structured clone carries the whole buffer', () => {
    const buffer = new ArrayBuffer(USE_LIMITS.callPayloadBytes + 1)
    const views = [new Uint8Array(buffer, 0, 1), new Uint8Array(buffer, buffer.byteLength - 1, 1), new DataView(buffer, 4, 8), new Float64Array(buffer, 8, 1)]
    expect(structuredClone(new Uint8Array(buffer, 0, 1)).buffer.byteLength).toBe(buffer.byteLength)
    for (const view of views) expect(isUseCallParams({ ...call, args: [view] })).toBe(false)
    expect(isUseCallParams({ ...call, args: [{ nested: [new Uint8Array(buffer, 0, 1)] }] })).toBe(false)
  })

  it('still takes a view of a buffer within the budget, whole or part', () => {
    const buffer = new ArrayBuffer(USE_LIMITS.callPayloadBytes)
    expect(isUseCallParams({ ...call, args: [new Uint8Array(buffer)] })).toBe(true)
    expect(isUseCallParams({ ...call, args: [new Uint8Array(buffer, 16, 32)] })).toBe(true)
    expect(isUseCallParams({ ...call, args: [new Uint8Array(new ArrayBuffer(64), 8, 16)] })).toBe(true)
  })

  it('refuses a named property on the argument list, which a structured clone keeps', () => {
    const args: unknown[] = []
    Object.assign(args, { hidden: 'x'.repeat(USE_LIMITS.callPayloadBytes + 1) })
    expect(isUseCallParams({ ...call, args })).toBe(false)
    const small: unknown[] = [1]
    Object.assign(small, { note: 'x' })
    expect(isUseCallParams({ ...call, args: small })).toBe(false)
  })
})

describe('isUseCancelParams', () => {
  it('takes the request id of the page\'s own call and nothing else', () => {
    expect(isUseCancelParams({ requestId: 'r1' })).toBe(true)
    for (const bad of [null, {}, { requestId: 1 }, { requestId: 'r1', extra: true }, 'r1']) expect(isUseCancelParams(bad)).toBe(false)
  })
})

describe('measureClonedBytes', () => {
  it('counts strings by their UTF-8 bytes and byte views by their length', () => {
    expect(measureClonedBytes(['é'], 100)).toBeGreaterThanOrEqual(2)
    expect(measureClonedBytes(new Uint8Array(40), 100)).toBeGreaterThanOrEqual(40)
    expect(measureClonedBytes(new Uint8Array(40), 39)).toBeNull()
  })

  it('counts the whole buffer behind a view, and each buffer once however many views of it a value holds', () => {
    const buffer = new ArrayBuffer(100)
    expect(measureClonedBytes(new Uint8Array(buffer, 10, 1), 1_000)).toBeGreaterThanOrEqual(100)
    expect(measureClonedBytes(new Uint8Array(buffer, 10, 1), 99)).toBeNull()
    expect(measureClonedBytes([new Uint8Array(buffer, 0, 50), new Uint8Array(buffer, 50, 50)], 1_000)).toBeLessThan(200)
    expect(measureClonedBytes([new Uint8Array(buffer, 0, 50), new Uint8Array(buffer, 50, 50)], 99)).toBeNull()
    expect(measureClonedBytes([new Uint8Array(new ArrayBuffer(100)), new Uint8Array(new ArrayBuffer(100))], 150)).toBeNull()
  })

  it('refuses a cycle and a value reached twice, so a shared structure cannot be walked as a tree', () => {
    const cycle: unknown[] = []
    cycle.push(cycle)
    expect(measureClonedBytes(cycle, 1_000_000)).toBeNull()
    const shared = { a: 1 }
    expect(measureClonedBytes([shared, shared], 1_000_000)).toBeNull()
  })

  it('refuses nesting past 32 levels without recursing', () => {
    let deep: unknown = 1
    for (let level = 0; level < 100_000; level += 1) deep = [deep]
    expect(measureClonedBytes(deep, 1_000_000)).toBeNull()
    let ok: unknown = 1
    for (let level = 0; level < 30; level += 1) ok = [ok]
    expect(measureClonedBytes(ok, 1_000_000)).not.toBeNull()
  })

  it('refuses a huge sparse array before walking its length', () => {
    const sparse: unknown[] = []
    sparse.length = 4_000_000_000
    expect(measureClonedBytes(sparse, 1_000_000)).toBeNull()
  })

  it('refuses an object with more keys than any honest call carries, before walking them', () => {
    const wide = Object.fromEntries(Array.from({ length: 70_000 }, (_, index) => [`k${index}`, 1]))
    expect(measureClonedBytes(wide, 100_000_000)).toBeNull()
  })

  it('refuses more nodes than any honest call carries', () => {
    expect(measureClonedBytes(Array.from({ length: 70_000 }, () => 1), 100_000_000)).toBeNull()
  })

  it('refuses what a structured clone could not have produced: functions, symbols, accessors, class instances', () => {
    expect(measureClonedBytes([() => 1], 1_000)).toBeNull()
    expect(measureClonedBytes([Symbol('x')], 1_000)).toBeNull()
    expect(measureClonedBytes([{ get a () { return 1 } }], 1_000)).toBeNull()
    expect(measureClonedBytes([new Date(0)], 1_000)).toBeNull()
    expect(measureClonedBytes([new Map()], 1_000)).toBeNull()
  })

  it('accepts plain data: null, booleans, numbers, bigints, nested arrays and objects, null-prototype objects', () => {
    const plain = Object.assign(Object.create(null) as object, { k: 'v' })
    expect(measureClonedBytes([null, undefined, true, 1, 2n, { a: [1, { b: 'c' }] }, plain], 1_000)).not.toBeNull()
  })
})

describe('answerRuleBroken: ETH_NET_0_1 call answers exactly one of data, revert and offchainLookup', () => {
  const bytes = new Uint8Array(1)
  it('accepts exactly one set', () => {
    expect(answerRuleBroken('ETH_NET_0_1', 'call', { data: bytes, revert: null, offchainLookup: null })).toBe(false)
    expect(answerRuleBroken('ETH_NET_0_1', 'call', { data: null, revert: bytes, offchainLookup: null })).toBe(false)
    expect(answerRuleBroken('ETH_NET_0_1', 'call', { data: null, revert: null, offchainLookup: bytes })).toBe(false)
  })

  it('refuses none set and two set, on the profile too', () => {
    expect(answerRuleBroken('ETH_NET_0_1', 'call', { data: null, revert: null, offchainLookup: null })).toBe(true)
    expect(answerRuleBroken('ETH_NET_0_1_READONLY', 'call', { data: bytes, revert: bytes, offchainLookup: null })).toBe(true)
  })

  it('leaves other functions and other codes alone, including a code another party defines under the same name', () => {
    expect(answerRuleBroken('ETH_NET_0_1', 'getCode', { data: null })).toBe(false)
    expect(answerRuleBroken('BTC_NET_0_1', 'call', { data: null, revert: null, offchainLookup: null })).toBe(false)
    expect(answerRuleBroken('ETH_NET_0_1@bisq.eth', 'call', { data: null, revert: null, offchainLookup: null })).toBe(false)
  })
})

describe('answerRuleBroken: GNOSIS_NET_0_1 call answers exactly one of data and revert', () => {
  const bytes = new Uint8Array(1)
  it('accepts exactly one set', () => {
    expect(answerRuleBroken('GNOSIS_NET_0_1', 'call', { data: bytes, revert: null })).toBe(false)
    expect(answerRuleBroken('GNOSIS_NET_0_1', 'call', { data: null, revert: bytes })).toBe(false)
  })

  it('refuses none set and two set, on the profile too, and reads no offchainLookup as an answer', () => {
    expect(answerRuleBroken('GNOSIS_NET_0_1', 'call', { data: null, revert: null })).toBe(true)
    expect(answerRuleBroken('GNOSIS_NET_0_1_READONLY', 'call', { data: bytes, revert: bytes })).toBe(true)
    expect(answerRuleBroken('GNOSIS_NET_0_1', 'call', { data: null, revert: null, offchainLookup: bytes })).toBe(true)
    expect(answerRuleBroken('GNOSIS_NET_0_1', 'call', 'data')).toBe(true)
  })

  it('leaves other functions and a code another party defines under the same name alone', () => {
    expect(answerRuleBroken('GNOSIS_NET_0_1', 'getCode', { data: null })).toBe(false)
    expect(answerRuleBroken('GNOSIS_NET_0_1@bisq.eth', 'call', { data: null, revert: null })).toBe(false)
    expect(answerRuleBroken('GNOSIS_NET_0_2', 'call', { data: null, revert: null })).toBe(false)
  })
})

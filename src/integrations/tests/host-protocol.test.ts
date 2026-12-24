import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../contracts/index.js'
import { FORBIDDEN_FIELDS, MAX_CALLS_AT_ONCE, MAX_FAILURE_DETAIL, budgetReasonOf, isProvenBlock, parseFromIntegration, parseToIntegration, replyCodeOf } from '../host-protocol.js'

const CODE = 'ETH_NET_0_1_READONLY'

describe('what the integration may say', () => {
  it('reads ready, a reply either way, a use, a call-code with and without serving, and a tunnel-opened', () => {
    expect(parseFromIntegration({ type: 'ready', provides: [CODE] })).toEqual({ ok: true, message: { type: 'ready', provides: [CODE] } })
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: true, value: 7 })).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: true, value: 7 } })
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: false, code: 'invalid' })).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: false, code: 'invalid' } })
    expect(parseFromIntegration({ type: 'use', id: 1, codes: [CODE], groups: ['read'] })).toMatchObject({ ok: true, message: { type: 'use', groups: ['read'] } })
    expect(parseFromIntegration({ type: 'call-code', id: 2, code: CODE, fn: 'chainId', args: [] })).toMatchObject({ ok: true })
    expect(parseFromIntegration({ type: 'call-code', id: 2, code: CODE, fn: 'chainId', args: [], serving: 5 })).toMatchObject({ ok: true, message: { serving: 5 } })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: true })).toMatchObject({ ok: true })
  })

  it('reads a stream that did not open with the code and the words its opener gave, and drops either that is not one', () => {
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: false })).toEqual({ ok: true, message: { type: 'tunnel-opened', id: 4, ok: false } })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: false, failure: 'unavailable', detail: '  this tunnel\n holds no   network ' })).toEqual({ ok: true, message: { type: 'tunnel-opened', id: 4, ok: false, failure: 'unavailable', detail: 'this tunnel holds no network' } })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: false, failure: 'oops', detail: 7 })).toEqual({ ok: true, message: { type: 'tunnel-opened', id: 4, ok: false } })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: false, failure: 'constructor' })).toEqual({ ok: true, message: { type: 'tunnel-opened', id: 4, ok: false } })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: false, detail: 'x'.repeat(MAX_FAILURE_DETAIL * 3) })).toMatchObject({ ok: true, message: { detail: 'x'.repeat(MAX_FAILURE_DETAIL) } })
  })

  it('refuses a stream that opened and still carries a failure, and any other field', () => {
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: true, failure: 'timeout' })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: true, detail: 'fine' })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 4, ok: false, host: 'a.example' })).toMatchObject({ ok: false, id: 4 })
  })

  it('reads the end of a background run with the failure it ended in, or with none', () => {
    expect(parseFromIntegration({ type: 'background-ended' })).toEqual({ ok: true, message: { type: 'background-ended' } })
    expect(parseFromIntegration({ type: 'background-ended', failure: 'timeout' })).toEqual({ ok: true, message: { type: 'background-ended', failure: 'timeout' } })
  })

  it('refuses an end of a background run that names a failure that is not an error code, or carries anything else', () => {
    expect(parseFromIntegration({ type: 'background-ended', failure: 'oops' })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'background-ended', failure: 3 })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'background-ended', failure: 'constructor' })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'background-ended', restarts: 4 })).toMatchObject({ ok: false })
  })

  it('reads lacks, which names a code and the functions its implementation was built without, and nothing more', () => {
    expect(parseFromIntegration({ type: 'lacks', code: CODE, missing: ['getOutspend'] })).toEqual({ ok: true, message: { type: 'lacks', code: CODE, missing: ['getOutspend'] } })
    for (const bad of [{ code: 'x', missing: ['a'] }, { code: CODE, missing: [] }, { code: CODE, missing: ['a b'] }, { code: CODE, missing: 'a' }, { code: CODE }, { code: CODE, missing: ['a'], extra: 1 }]) {
      expect(parseFromIntegration({ type: 'lacks', ...bad }), JSON.stringify(bad)).toMatchObject({ ok: false })
    }
  })

  it('reads a ready that says the tunnel opener is registered, and refuses any other value of that field', () => {
    expect(parseFromIntegration({ type: 'ready', provides: [], tunnel: true })).toEqual({ ok: true, message: { type: 'ready', provides: [], tunnel: true } })
    expect(parseFromIntegration({ type: 'ready', provides: [], tunnel: false })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'ready', provides: [], tunnel: 'yes' })).toMatchObject({ ok: false })
  })

  it('reads a ready that says how many calls are answered at once, a whole number from 1 to 48, and refuses any other value of that field', () => {
    for (const atOnce of [1, 8, MAX_CALLS_AT_ONCE]) expect(parseFromIntegration({ type: 'ready', provides: [CODE], atOnce })).toEqual({ ok: true, message: { type: 'ready', provides: [CODE], atOnce } })
    expect(MAX_CALLS_AT_ONCE).toBe(48)
    for (const bad of [0, 49, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '16', null, true, [16]]) expect(parseFromIntegration({ type: 'ready', provides: [CODE], atOnce: bad }), String(bad)).toMatchObject({ ok: false })
  })

  it('reads a ready that says an opener of datagram channels is registered too', () => {
    expect(parseFromIntegration({ type: 'ready', provides: [], tunnel: true, datagrams: true })).toEqual({ ok: true, message: { type: 'ready', provides: [], tunnel: true, datagrams: true } })
    expect(parseFromIntegration({ type: 'ready', provides: [], tunnel: true, datagrams: false })).toEqual({ ok: true, message: { type: 'ready', provides: [], tunnel: true } })
    expect(parseFromIntegration({ type: 'ready', provides: [], tunnel: true, datagrams: 'yes' })).toMatchObject({ ok: false })
  })

  it('reads a tunnel-open of a datagram channel, which names no far end and no other kind', () => {
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, kind: 'udp', isolation: 'ab12' })).toEqual({ ok: true, message: { type: 'tunnel-open', id: 1, kind: 'udp', isolation: 'ab12' } })
    for (const bad of [{ kind: 'tcp', isolation: 'ab' }, { kind: 'udp' }, { kind: 'udp', isolation: '' }, { kind: 'udp', isolation: 'ab', host: 'a.test' }]) {
      expect(parseToIntegration({ type: 'tunnel-open', id: 1, ...bad }), JSON.stringify(bad)).toMatchObject({ ok: false, id: 1 })
    }
  })

  it('reads the request for an AI agent\'s mode as a type and an id, and refuses anything more or less', () => {
    expect(parseFromIntegration({ type: 'mode', id: 4 })).toEqual({ ok: true, message: { type: 'mode', id: 4 } })
    expect(parseFromIntegration({ type: 'mode', id: 4, mode: 'auto' })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'mode', id: 4, set: 'auto' })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'mode', id: 4, caller: 'x' })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'mode' })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'mode', id: 0 })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'mode', id: '4' })).toMatchObject({ ok: false })
  })

  it('reads an AI agent\'s plan as a list of one to sixteen steps and refuses anything else', () => {
    const steps = [{ code: 'IPFS_0_1', fn: 'add', why: 'Keep it' }]
    expect(parseFromIntegration({ type: 'plan', id: 4, steps })).toEqual({ ok: true, message: { type: 'plan', id: 4, steps } })
    expect(parseFromIntegration({ type: 'plan', id: 4, steps: Array.from({ length: 16 }, () => steps[0]) })).toMatchObject({ ok: true })
    expect(parseFromIntegration({ type: 'plan', id: 4, steps: Array.from({ length: 17 }, () => steps[0]) })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'plan', id: 4, steps: [] })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'plan', id: 4, steps: 'add' })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'plan', steps })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'plan', id: 4, steps, approved: true })).toMatchObject({ ok: false, id: 4 })
    expect(parseFromIntegration({ type: 'plan', id: 4, steps, caller: 'x' })).toMatchObject({ ok: false, id: 4 })
  })

  it('keeps the words a failed reply carries for the log, as one clean line cut to the length of a text record, and leaves out words that are not text or are empty', () => {
    const failed = (detail: unknown): unknown => parseFromIntegration({ type: 'reply', id: 3, ok: false, code: 'denied', detail })
    expect(failed('the table has no such name')).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: false, code: 'denied', detail: 'the table has no such name' } })
    expect(failed('a\nb\u0000c\t  d')).toMatchObject({ message: { detail: 'a b c d' } })
    expect(failed('z'.repeat(MAX_FAILURE_DETAIL + 10))).toMatchObject({ message: { detail: 'z'.repeat(MAX_FAILURE_DETAIL) } })
    expect(failed('z'.repeat(MAX_FAILURE_DETAIL * 50))).toMatchObject({ message: { detail: 'z'.repeat(MAX_FAILURE_DETAIL) } })
    for (const given of [undefined, '', ' \n ', 7, null, { text: 'x' }, ['x']]) {
      expect(failed(given), JSON.stringify(given)).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: false, code: 'denied' } })
    }
  })

  it('refuses words on an answer that succeeded or a stream, which fail nothing', () => {
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: true, value: 1, detail: 'x' })).toMatchObject({ ok: false, id: 3 })
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: true, stream: true, detail: 'x' })).toMatchObject({ ok: false, id: 3 })
  })

  it('maps a code that is not one of the spellings to unavailable, and keeps the ones that are', () => {
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: false, code: 'oops' })).toMatchObject({ message: { code: 'unavailable' } })
    expect(replyCodeOf('limit')).toBe('limit')
    expect(replyCodeOf('constructor')).toBe('unavailable')
    expect(replyCodeOf(undefined)).toBe('unavailable')
  })

  it.each(FORBIDDEN_FIELDS)('refuses a request that carries %s, and keeps its id so the refusal reaches it', (field) => {
    const refused = parseFromIntegration({ type: 'call-code', id: 9, code: CODE, fn: 'chainId', args: [], [field]: 'x' })
    expect(refused).toMatchObject({ ok: false, id: 9 })
    expect((refused as { reason: string }).reason).toContain(field)
    expect(parseFromIntegration({ type: 'use', id: 9, codes: [CODE], [field]: 'x' })).toMatchObject({ ok: false, id: 9 })
    expect(parseFromIntegration({ type: 'reply', id: 9, ok: true, value: 1, [field]: 'x' })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'ready', provides: [], [field]: 'x' })).toMatchObject({ ok: false })
  })

  it('refuses a request that still carries a word on a name\'s other records, as it refuses any field it does not know, and keeps its id', () => {
    for (const word of ['inherited', 'set', 'unknown', 'always']) {
      const refused = parseFromIntegration({ type: 'call-code', id: 9, code: CODE, fn: 'chainId', args: [], otherRecords: word })
      expect(refused, word).toMatchObject({ ok: false, id: 9 })
      expect((refused as { reason: string }).reason).toContain('otherRecords')
    }
    expect(parseFromIntegration({ type: 'call-code', id: 9, code: CODE, fn: 'chainId', args: [], proof: 'with' })).toMatchObject({ ok: true })
  })

  it('refuses what is not shaped like a message', () => {
    for (const data of [null, 'x', 5, [], { type: 'nope', id: 1 }, { type: 'reply', ok: true }, { type: 'reply', id: 0, ok: true }, { type: 'reply', id: 1.5, ok: true }, { type: 'reply', id: 1, ok: true, code: 'denied' }, { type: 'reply', id: 1, ok: false, value: 1 }, { type: 'reply', id: 1 }]) {
      expect(parseFromIntegration(data).ok, JSON.stringify(data)).toBe(false)
    }
    expect(parseFromIntegration({ type: 'use', id: 1, codes: [] })).toMatchObject({ ok: false, id: 1 })
    expect(parseFromIntegration({ type: 'use', id: 1, codes: Array.from({ length: 9 }, () => CODE) })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'use', id: 1, codes: ['not a code'] })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'use', id: 1, codes: [CODE], groups: ['Not A Group'] })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'call-code', id: 1, code: CODE, fn: 'constructor', args: [] })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'call-code', id: 1, code: CODE, fn: 'chainId', args: new Array(17).fill(0) })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'call-code', id: 1, code: CODE, fn: 'chainId', args: [], serving: 'x' })).toMatchObject({ ok: false, id: 1 })
    expect(parseFromIntegration({ type: 'ready', provides: ['x'] })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'ready', provides: Array.from({ length: 65 }, () => CODE) })).toMatchObject({ ok: false })
    expect(parseFromIntegration({ type: 'tunnel-opened', id: 1, ok: 'yes' })).toMatchObject({ ok: false })
  })

  it('refuses a message with a symbol key', () => {
    expect(parseFromIntegration({ type: 'ready', provides: [], [Symbol('x')]: 1 })).toMatchObject({ ok: false })
  })
})

describe('what the browser may say, as the host document reads it', () => {
  it('reads a call with its depth and deadline, a cancel, an answer either way and a tunnel-open', () => {
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 2, deadlineAt: 1000 })).toMatchObject({ ok: true, message: { depth: 2, deadlineAt: 1000 } })
    expect(parseToIntegration({ type: 'cancel', id: 1 })).toMatchObject({ ok: true })
    expect(parseToIntegration({ type: 'answer', id: 1, ok: true, value: [null] })).toMatchObject({ ok: true })
    expect(parseToIntegration({ type: 'answer', id: 1, ok: false, code: 'denied' })).toMatchObject({ ok: true, message: { code: 'denied' } })
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: 'example.test', port: 443, isolation: 'ab12' })).toEqual({ ok: true, message: { type: 'tunnel-open', id: 1, host: 'example.test', port: 443, isolation: 'ab12' } })
  })

  it('reads a call that has no deadline, which the browser says as an infinite one, and refuses a deadline that is minus infinity or not a number', () => {
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Infinity })).toMatchObject({ ok: true, message: { depth: 1, deadlineAt: Infinity } })
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: -Infinity })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: null })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: '1000' })).toMatchObject({ ok: false })
  })

  it('reads the row a call serves when it carries one, as an id and the name the declaration gave it, and refuses any other shape', () => {
    const call = { type: 'call', id: 1, code: CODE, fn: 'canonical', args: [], depth: 1, deadlineAt: 1000 }
    const row = { id: 'https://reader.example#reader@web3', own: 'web3' }
    expect(parseToIntegration({ ...call, row })).toMatchObject({ ok: true, message: { row } })
    expect(parseToIntegration({ ...call, row: { id: row.id } })).toMatchObject({ ok: true, message: { row: { id: row.id } } })
    const plain = parseToIntegration(call)
    expect(plain.ok && 'row' in plain.message).toBe(false)
    for (const bad of ['row', null, [], {}, { id: '' }, { id: 1 }, { id: row.id, own: '' }, { id: row.id, own: 3 }, { id: row.id, endpoint: {} }, { id: 'x'.repeat(513) }]) expect(parseToIntegration({ ...call, row: bad }), JSON.stringify(bad)).toMatchObject({ ok: false })
  })

  it('reads what the caller asked of the proof when the call carries it, and refuses any other spelling', () => {
    const call = { type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: 1000 }
    expect(parseToIntegration({ ...call, proof: 'with' })).toMatchObject({ ok: true, message: { proof: 'with' } })
    expect(parseToIntegration({ ...call, proof: 'only' })).toMatchObject({ ok: true, message: { proof: 'only' } })
    const plain = parseToIntegration(call)
    expect(plain.ok && 'proof' in plain.message).toBe(false)
    for (const proof of ['always', '', 1, null, true]) expect(parseToIntegration({ ...call, proof }), String(proof)).toMatchObject({ ok: false })
  })

  it('reads that a row above was passed over when the call says so, and only as true', () => {
    const call = { type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: 1000 }
    expect(parseToIntegration({ ...call, passedOver: true })).toMatchObject({ ok: true, message: { passedOver: true } })
    const plain = parseToIntegration(call)
    expect(plain.ok && 'passedOver' in plain.message).toBe(false)
    for (const passedOver of [false, 1, 'true', null]) expect(parseToIntegration({ ...call, passedOver }), String(passedOver)).toMatchObject({ ok: false })
  })

  it('carries no caller, origin, declaration or party: a call that names one is refused', () => {
    for (const field of ['caller', 'origin', 'declarationId', 'onBehalfOf']) {
      const refused = parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: 1000, [field]: 'x' })
      expect(refused, field).toMatchObject({ ok: false, id: 1 })
    }
  })

  it('refuses a tunnel-open without the isolation token, with an oversized one, or with a field of the integration\'s kind', () => {
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: 'a.test', port: 443 })).toMatchObject({ ok: false, id: 1 })
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: 'a.test', port: 443, isolation: '' })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: 'a.test', port: 443, isolation: 'a'.repeat(129) })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: 'a.test', port: 443, isolation: 'ab', origin: 'https://x.test' })).toMatchObject({ ok: false })
  })

  it('refuses a call without a usable depth or deadline, and a tunnel-open without a usable address', () => {
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 0, deadlineAt: 1000 })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Number.NaN })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: '', port: 443, isolation: 'ab12' })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'tunnel-open', id: 1, host: 'a.test', port: 70_000, isolation: 'ab12' })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'cancel' })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'other', id: 1 })).toMatchObject({ ok: false })
  })
})

describe('the messages of a stream', () => {
  it('reads, from the integration, a reply that a stream follows, a step either way, a pull, a cancel and a call-code for a stream', () => {
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: true, stream: true })).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: true, stream: true } })
    expect(parseFromIntegration({ type: 'step', id: 3, ok: true, done: false, value: 6 })).toEqual({ ok: true, message: { type: 'step', id: 3, ok: true, done: false, value: 6 } })
    expect(parseFromIntegration({ type: 'step', id: 3, ok: true, done: true, value: { sent: 1 } })).toMatchObject({ ok: true, message: { done: true } })
    expect(parseFromIntegration({ type: 'step', id: 3, ok: false, code: 'timeout' })).toEqual({ ok: true, message: { type: 'step', id: 3, ok: false, code: 'timeout' } })
    expect(parseFromIntegration({ type: 'pull', id: 3 })).toEqual({ ok: true, message: { type: 'pull', id: 3 } })
    expect(parseFromIntegration({ type: 'cancel', id: 3 })).toEqual({ ok: true, message: { type: 'cancel', id: 3 } })
    expect(parseFromIntegration({ type: 'forgot', id: 3 })).toEqual({ ok: true, message: { type: 'forgot', id: 3 } })
    expect(parseFromIntegration({ type: 'forgot', id: 3, extra: 1 }).ok).toBe(false)
    expect(parseFromIntegration({ type: 'call-code', id: 2, code: CODE, fn: 'watchBlocks', args: [1], stream: true })).toMatchObject({ ok: true, message: { stream: true } })
    expect(parseFromIntegration({ type: 'call-code', id: 2, code: CODE, fn: 'watchBlocks', args: [], serving: 5, stream: true })).toMatchObject({ ok: true, message: { serving: 5, stream: true } })
    expect(parseFromIntegration({ type: 'call-code', id: 2, code: CODE, fn: 'chainId', args: [] })).not.toHaveProperty('message.stream')
  })

  it('refuses, from the integration, a stream reply with a value or a code, a step that does not say whether it is done, and a pull or cancel with a field', () => {
    for (const data of [
      { type: 'reply', id: 3, ok: true, stream: true, value: 1 },
      { type: 'reply', id: 3, ok: false, stream: true },
      { type: 'reply', id: 3, ok: true, stream: false },
      { type: 'step', id: 3, ok: true, value: 1 },
      { type: 'step', id: 3, ok: true, done: 'yes', value: 1 },
      { type: 'step', id: 3, ok: true, done: false, code: 'denied' },
      { type: 'step', id: 3, ok: false, done: true },
      { type: 'step', id: 3, ok: false, code: 'denied', value: 1 },
      { type: 'step', ok: true, done: false },
      { type: 'pull', id: 0 },
      { type: 'pull', id: 3, ok: true },
      { type: 'cancel' },
      { type: 'call-code', id: 2, code: CODE, fn: 'watchBlocks', args: [], stream: false }
    ]) {
      expect(parseFromIntegration(data).ok, JSON.stringify(data)).toBe(false)
    }
  })

  it('maps a code a step reports that is not one of the spellings to unavailable', () => {
    expect(parseFromIntegration({ type: 'step', id: 3, ok: false, code: 'oops' })).toMatchObject({ message: { code: 'unavailable' } })
    expect(parseToIntegration({ type: 'step', id: 3, ok: false, code: 'constructor' })).toMatchObject({ message: { code: 'unavailable' } })
  })

  it('reads, from the browser, a pull and a step either way, and refuses what they must not carry', () => {
    expect(parseToIntegration({ type: 'pull', id: 3 })).toEqual({ ok: true, message: { type: 'pull', id: 3 } })
    expect(parseToIntegration({ type: 'step', id: 3, ok: true, done: false, value: [1] })).toEqual({ ok: true, message: { type: 'step', id: 3, ok: true, done: false, value: [1] } })
    expect(parseToIntegration({ type: 'step', id: 3, ok: false, code: 'closed' })).toEqual({ ok: true, message: { type: 'step', id: 3, ok: false, code: 'closed' } })
    expect(parseToIntegration({ type: 'pull', id: 3, depth: 1 })).toMatchObject({ ok: false, id: 3 })
    expect(parseToIntegration({ type: 'step', id: 3, ok: true, value: 1 })).toMatchObject({ ok: false, id: 3 })
    expect(parseToIntegration({ type: 'step', id: 3, ok: true, done: true, origin: 'https://x.test' })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'step', ok: true, done: false })).toMatchObject({ ok: false })
  })
})

describe('the reason a limit was reached', () => {
  it('is carried to the document for the spent budget only, with a failed answer or a failed step', () => {
    for (const type of ['answer', 'step'] as const) {
      expect(parseToIntegration({ type, id: 3, ok: false, code: 'limit', platformCode: BUDGET_REASON })).toEqual({ ok: true, message: { type, id: 3, ok: false, code: 'limit', platformCode: BUDGET_REASON } })
      expect(parseToIntegration({ type, id: 3, ok: false, code: 'limit' }), `${type} with no reason`).toEqual({ ok: true, message: { type, id: 3, ok: false, code: 'limit' } })
    }
  })

  it('refuses a platformCode that is not the budget\'s, one with another code, and one on a success', () => {
    for (const type of ['answer', 'step'] as const) {
      expect(parseToIntegration({ type, id: 3, ok: false, code: 'limit', platformCode: 'EADDRINUSE' }), `${type}: another detail`).toMatchObject({ ok: false, id: 3 })
      expect(parseToIntegration({ type, id: 3, ok: false, code: 'timeout', platformCode: BUDGET_REASON }), `${type}: another code`).toMatchObject({ ok: false, id: 3 })
    }
    expect(parseToIntegration({ type: 'answer', id: 3, ok: true, value: 1, platformCode: BUDGET_REASON })).toMatchObject({ ok: false, id: 3 })
    expect(parseToIntegration({ type: 'step', id: 3, ok: true, done: false, value: 1, platformCode: BUDGET_REASON })).toMatchObject({ ok: false, id: 3 })
  })

  it('is told of a refusal only when it is a limit whose engine detail is the budget\'s', () => {
    expect(budgetReasonOf('limit', BUDGET_REASON)).toEqual({ platformCode: BUDGET_REASON })
    expect(budgetReasonOf('limit', undefined)).toEqual({})
    expect(budgetReasonOf('limit', 'ENOSPC')).toEqual({})
    expect(budgetReasonOf('denied', BUDGET_REASON)).toEqual({})
  })
})

describe('the proof an answer carries beside its value', () => {
  const reply = (extra: Record<string, unknown>): unknown => parseFromIntegration({ type: 'reply', id: 3, ok: true, value: 1, ...extra })

  it('knows a block number: a whole number from 0 to 9007199254740991', () => {
    for (const block of [0, 1, 19_000_000, Number.MAX_SAFE_INTEGER]) expect(isProvenBlock(block), String(block)).toBe(true)
    for (const block of [-1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '7', null, undefined, 7n]) expect(isProvenBlock(block), String(block)).toBe(false)
  })

  it('reads the mark of a reply, with the block when it is one', () => {
    expect(reply({ proven: true })).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: true, value: 1, proven: true } })
    expect(reply({ proven: true, block: 19_000_000 })).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: true, value: 1, proven: true, block: 19_000_000 } })
  })

  it('leaves the mark out, and the answer unproven, when it is not one the browser can read', () => {
    for (const extra of [{ proven: false }, { proven: 'yes' }, { proven: 1 }, { block: 5 }]) {
      expect(reply(extra), JSON.stringify(extra)).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: true, value: 1 } })
    }
    for (const block of [1.5, -1, '5', Number.MAX_SAFE_INTEGER + 1]) expect(reply({ proven: true, block }), String(block)).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: true, value: 1, proven: true } })
  })

  it('refuses a mark on a failure and on a stream, which have no single answer to prove', () => {
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: false, code: 'unavailable', proven: true })).toMatchObject({ ok: false, id: 3 })
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: false, code: 'unavailable', block: 4 })).toMatchObject({ ok: false, id: 3 })
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: true, stream: true, proven: true })).toMatchObject({ ok: false, id: 3 })
  })

  it('reads the words of a failed reply as text, and leaves out what is no text or is longer than a failure\'s words', () => {
    const failed = (words: unknown): unknown => parseFromIntegration({ type: 'reply', id: 3, ok: false, code: 'unavailable', words })
    expect(failed('a sentence')).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: false, code: 'unavailable', words: 'a sentence' } })
    for (const words of [undefined, 7, null, { text: 'x' }, 'x'.repeat(MAX_FAILURE_DETAIL + 1)]) expect(failed(words), String(words)).toEqual({ ok: true, message: { type: 'reply', id: 3, ok: false, code: 'unavailable' } })
    expect(parseFromIntegration({ type: 'reply', id: 3, ok: true, value: 1, words: 'x' })).toMatchObject({ ok: false, id: 3 })
  })

  it('reads a call-code that asks for proof with `with` or `only`, and refuses any other ask and one for a stream', () => {
    const call = (extra: Record<string, unknown>): unknown => parseFromIntegration({ type: 'call-code', id: 4, code: CODE, fn: 'call', args: [], ...extra })
    expect(call({ proof: 'with' })).toMatchObject({ ok: true, message: { proof: 'with' } })
    expect(call({ proof: 'only', serving: 2 })).toMatchObject({ ok: true, message: { proof: 'only', serving: 2 } })
    expect(call({})).not.toHaveProperty('message.proof')
    for (const proof of ['always', true, 1, null, '']) expect(call({ proof }), String(proof)).toMatchObject({ ok: false, id: 4 })
    expect(call({ proof: 'with', stream: true })).toMatchObject({ ok: false, id: 4 })
  })

  it('tells the document the mark of an answer beside the value, only with a proven one naming a block', () => {
    const answer = (extra: Record<string, unknown>): unknown => parseToIntegration({ type: 'answer', id: 4, ok: true, value: 1, ...extra })
    expect(answer({ proven: true, block: 7 })).toEqual({ ok: true, message: { type: 'answer', id: 4, ok: true, value: 1, proven: true, block: 7 } })
    expect(answer({ proven: false })).toEqual({ ok: true, message: { type: 'answer', id: 4, ok: true, value: 1, proven: false } })
    expect(answer({})).toEqual({ ok: true, message: { type: 'answer', id: 4, ok: true, value: 1 } })
    for (const extra of [{ proven: 'yes' }, { proven: false, block: 7 }, { block: 7 }, { proven: true, block: 1.5 }]) expect(answer(extra), JSON.stringify(extra)).toMatchObject({ ok: false, id: 4 })
    expect(parseToIntegration({ type: 'answer', id: 4, ok: false, code: 'unavailable', proven: true })).toMatchObject({ ok: false, id: 4 })
  })
})

describe('what an integration says of how it stands, and of a call it declined', () => {
  it('reads a condition with words, and one with none that clears the id', () => {
    expect(parseFromIntegration({ type: 'condition', id: 'vaults', words: 'the operators disagree' })).toEqual({ ok: true, message: { type: 'condition', id: 'vaults', words: 'the operators disagree' } })
    expect(parseFromIntegration({ type: 'condition', id: 'vaults' })).toEqual({ ok: true, message: { type: 'condition', id: 'vaults' } })
  })

  it('reads a condition marked standing, only with words, and only as true', () => {
    expect(parseFromIntegration({ type: 'condition', id: 'client', words: 'it could not start', standing: true })).toEqual({ ok: true, message: { type: 'condition', id: 'client', words: 'it could not start', standing: true } })
    for (const message of [{ type: 'condition', id: 'client', standing: true }, { type: 'condition', id: 'client', words: 'down', standing: false }, { type: 'condition', id: 'client', words: 'down', standing: 'yes' }]) {
      expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: false })
    }
  })

  it('leaves the rule for an id to the browser that keeps the reports, and carries empty words for what was no text, so neither is a strike', () => {
    expect(parseFromIntegration({ type: 'condition', id: 'Bad Id', words: 'x' })).toEqual({ ok: true, message: { type: 'condition', id: 'Bad Id', words: 'x' } })
    expect(parseFromIntegration({ type: 'condition', id: '', words: '' })).toEqual({ ok: true, message: { type: 'condition', id: '', words: '' } })
  })

  it('refuses a condition that is not the shape the preload makes of one', () => {
    const bad: unknown[] = [
      { type: 'condition' }, { type: 'condition', id: 7 }, { type: 'condition', id: 'x'.repeat(65) }, { type: 'condition', id: 'x', words: 7 },
      { type: 'condition', id: 'x', words: 'x'.repeat(81) }, { type: 'condition', id: 'x', words: 'two\nlines' }, { type: 'condition', id: 'x', words: ' padded ' },
      { type: 'condition', id: 'x', words: 'ok', extra: 1 }, { type: 'condition', id: 'x', caller: 'integration:evil' }
    ]
    for (const message of bad) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: false })
  })

  it('reads a failure that declined the call as invalid with the mark, for a reply and a step, and takes no mark on anything else', () => {
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, detail: 'the explorer said no' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, detail: 'the explorer said no' } })
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'unavailable', refused: true })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'invalid', refused: true } })
    expect(parseFromIntegration({ type: 'step', id: 1, ok: false, code: 'unavailable', refused: true })).toEqual({ ok: true, message: { type: 'step', id: 1, ok: false, code: 'invalid', refused: true } })
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'invalid' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'invalid' } })
    for (const message of [
      { type: 'reply', id: 1, ok: true, value: 1, refused: true }, { type: 'reply', id: 1, ok: false, code: 'invalid', refused: false }, { type: 'reply', id: 1, ok: false, code: 'invalid', refused: 'yes' },
      { type: 'step', id: 1, ok: true, done: false, value: 1, refused: true }, { type: 'step', id: 1, ok: false, code: 'invalid', refused: 1 }
    ]) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: false })
  })

  it('reads a failure that said the call reached a limit as limit with the mark, for a reply and a step, and takes no mark on anything else', () => {
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'limit', limited: true, detail: 'the space is full' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'limit', limited: true, detail: 'the space is full' } })
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'unavailable', limited: true })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'limit', limited: true } })
    expect(parseFromIntegration({ type: 'step', id: 1, ok: false, code: 'unavailable', limited: true })).toEqual({ ok: true, message: { type: 'step', id: 1, ok: false, code: 'limit', limited: true } })
    // A limit that only carries the code, as the failure of a nested call does, stays a plain failure.
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'limit' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'limit' } })
    for (const message of [
      { type: 'reply', id: 1, ok: true, value: 1, limited: true }, { type: 'reply', id: 1, ok: false, code: 'limit', limited: false }, { type: 'reply', id: 1, ok: false, code: 'limit', limited: 'yes' },
      { type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, limited: true }, { type: 'step', id: 1, ok: true, done: false, value: 1, limited: true }, { type: 'step', id: 1, ok: false, code: 'limit', limited: 1 },
      { type: 'step', id: 1, ok: false, code: 'invalid', refused: true, limited: true }
    ]) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: false })
  })

  it('reads a failure that said its write sent and kept nothing as unavailable with the mark, for a reply only, with the words beside it, and takes the mark on nothing else', () => {
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: true, detail: 'log', words: 'nothing was sent' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: true, detail: 'log', words: 'nothing was sent' } })
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'timeout', unsent: true })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: true } })
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: true, words: 7 })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: true } })
    for (const message of [
      { type: 'reply', id: 1, ok: true, value: 1, unsent: true }, { type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: false }, { type: 'reply', id: 1, ok: false, code: 'unavailable', unsent: 'yes' },
      { type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, unsent: true }, { type: 'reply', id: 1, ok: false, code: 'limit', limited: true, unsent: true },
      { type: 'step', id: 1, ok: false, code: 'unavailable', unsent: true }
    ]) expect(parseFromIntegration(message), JSON.stringify(message)).toMatchObject({ ok: false })
  })

  it('carries the words a declined call and a limit were given beside the detail, as a failure\'s words are taken: text only, within the bound a failure\'s words may have', () => {
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, detail: 'log', words: 'the explorer said no' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, detail: 'log', words: 'the explorer said no' } })
    expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'limit', limited: true, words: 'the space is full' })).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'limit', limited: true, words: 'the space is full' } })
    for (const words of [7, null, {}, 'x'.repeat(MAX_FAILURE_DETAIL + 1)]) {
      expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'invalid', refused: true, words }), String(words)).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'invalid', refused: true } })
      expect(parseFromIntegration({ type: 'reply', id: 1, ok: false, code: 'limit', limited: true, words }), String(words)).toEqual({ ok: true, message: { type: 'reply', id: 1, ok: false, code: 'limit', limited: true } })
    }
    // A step carries no words: only a call's answer can tell the asker why.
    expect(parseFromIntegration({ type: 'step', id: 1, ok: false, code: 'invalid', refused: true, words: 'no' })).toMatchObject({ ok: false })
  })
})

describe('a forget the browser sends, as the host document reads it', () => {
  it('names between one and 64 partitions, or says all and names none', () => {
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: ['a', 'b'] })).toEqual({ ok: true, message: { type: 'forget', id: 1, partitions: ['a', 'b'] } })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], all: true })).toEqual({ ok: true, message: { type: 'forget', id: 1, partitions: [], all: true } })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [] })).toMatchObject({ ok: false })
  })

  it('refuses an all that names a partition, or is anything but true, or a field it does not know', () => {
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: ['a'], all: true })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], all: false })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], all: 1 })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, all: true })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], all: true, scope: 'x' })).toMatchObject({ ok: false })
  })
})

describe('the site id the browser hands a call, and the site ids of a Delete, as the host document reads them', () => {
  const CALL = { type: 'call', id: 1, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: 1000 }

  it('reads a call with a site id, beside its partition, and a call with none', () => {
    expect(parseToIntegration({ ...CALL, partition: 'space-a', siteId: 'id-a' })).toEqual({ ok: true, message: { ...CALL, partition: 'space-a', siteId: 'id-a' } })
    expect(parseToIntegration(CALL)).toEqual({ ok: true, message: CALL })
  })

  it('refuses a site id that is not opaque text of a bound: empty, not text, or longer than a stamp', () => {
    for (const siteId of ['', 7, null, ['id-a'], 'k'.repeat(257)]) expect(parseToIntegration({ ...CALL, siteId }), String(siteId)).toMatchObject({ ok: false })
  })

  it('reads the site ids a Delete ended alone, when the host holds no stamp the Delete retired, and no forget that names nothing', () => {
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], siteIds: ['id-a'] })).toEqual({ ok: true, message: { type: 'forget', id: 1, partitions: [], siteIds: ['id-a'] } })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], siteIds: [] })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, siteIds: ['id-a'] })).toMatchObject({ ok: false })
  })

  it('reads a Delete with the site ids of its sites, and a Delete with none', () => {
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: ['a'], siteIds: ['id-a', 'id-b'] })).toEqual({ ok: true, message: { type: 'forget', id: 1, partitions: ['a'], siteIds: ['id-a', 'id-b'] } })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: ['a'] })).toEqual({ ok: true, message: { type: 'forget', id: 1, partitions: ['a'] } })
  })

  it('refuses site ids that are not a list of at most 64 opaque texts, and any with a clear, which ids outlast', () => {
    for (const siteIds of ['id-a', [''], [7], Array.from({ length: 65 }, (_, at) => `k${String(at)}`)]) expect(parseToIntegration({ type: 'forget', id: 1, partitions: ['a'], siteIds }), JSON.stringify(siteIds)).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: ['a'], siteIds: Array.from({ length: 64 }, (_, at) => `k${String(at)}`) })).toMatchObject({ ok: true })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], all: true, siteIds: ['id-a'] })).toMatchObject({ ok: false })
    expect(parseToIntegration({ type: 'forget', id: 1, partitions: [], all: true, siteIds: [] })).toMatchObject({ ok: false })
  })
})

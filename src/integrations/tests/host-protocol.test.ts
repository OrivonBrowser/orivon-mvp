import { describe, expect, it } from 'vitest'
import { FORBIDDEN_FIELDS, parseFromIntegration, parseToIntegration, replyCodeOf } from '../host-protocol.js'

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

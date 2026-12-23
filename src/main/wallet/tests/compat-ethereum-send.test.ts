import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { providerCrashed, unreadableAnswer } from '../../standards/standard-router.js'
import { CONNECTED, HASH, MINE, ORIGIN, OTHER, RAW, handlerOf, ok, refused, worldOf } from './compat-ethereum-support.js'

describe('telling the nonces how the send of a transaction ended', () => {
  const transaction = { to: OTHER, value: '0xde0b6b3a7640000', gas: '0x5208' }

  const told = () => {
    const sent: Array<{ address: string | undefined, raw: Uint8Array, outcome: string }> = []
    return { sent, nonces: { sent: (address: string | undefined, raw: Uint8Array, outcome: string) => { sent.push({ address, raw, outcome }) } } }
  }
  const at = (fn: string, answer: () => unknown) => (_code: string, called: string): unknown => {
    if (called === 'getAddresses') return [MINE]
    if (called === 'signTransaction') return RAW
    if (called === fn) return answer()
    return HASH
  }

  it('tells that the bytes were sent, for the address the transaction was signed from', async () => {
    const { sent, nonces } = told()
    const { handle } = handlerOf({ nonces })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, worldOf({ held: CONNECTED }).tools)).toEqual(ok(HASH))
    expect(sent).toEqual([{ address: MINE, raw: RAW, outcome: 'sent' }])
  })

  it.each([['invalid', 'not-sent'], ['unavailable', 'not-sent'], ['limit', 'not-sent'], ['denied', 'unknown'], ['revoked', 'unknown'], ['timeout', 'unknown'], ['closed', 'unknown']] as const)('tells %s of the network as %s', async (code, outcome) => {
    const { sent, nonces } = told()
    const { handle } = handlerOf({ nonces })
    const world = worldOf({ held: CONNECTED, call: at('sendRawTransaction', () => { throw fail(code, 'no') }) })
    expect((await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).ok).toBe(false)
    expect(sent.map((entry) => entry.outcome)).toEqual([outcome])
  })

  it('tells an answer the router could not read, and a provider that crashed, as outcomes not known, because the bytes may be in a pool', async () => {
    for (const make of [() => unreadableAnswer(fail('invalid', 'x')), () => providerCrashed(fail('unavailable', 'x'))]) {
      const { sent, nonces } = told()
      const { handle } = handlerOf({ nonces })
      const world = worldOf({ held: CONNECTED, call: at('sendRawTransaction', () => { throw make() }) })
      expect((await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).ok).toBe(false)
      expect(sent.map((entry) => entry.outcome)).toEqual(['unknown'])
    }
  })

  it('tells that the bytes may have been sent when the answer is not a transaction hash', async () => {
    const { sent, nonces } = told()
    const { handle } = handlerOf({ nonces })
    const world = worldOf({ held: CONNECTED, call: at('sendRawTransaction', () => 7) })
    expect((await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).ok).toBe(false)
    expect(sent.map((entry) => entry.outcome)).toEqual(['unknown'])
  })

  it('tells that nothing was sent when the page stopped waiting while the sheet was open', async () => {
    const { sent, nonces } = told()
    const { handle } = handlerOf({ nonces })
    const world = worldOf({ held: CONNECTED, call: (_code, fn, _args, w) => { if (fn === 'getAddresses') return [MINE]; w.abandon.abort(); return RAW } })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
    expect(sent).toEqual([{ address: MINE, raw: RAW, outcome: 'not-sent' }])
  })

  it('tells nothing for a transaction that was never signed', async () => {
    const { sent, nonces } = told()
    const { handle } = handlerOf({ nonces })
    const world = worldOf({ held: CONNECTED, call: (_code, fn) => { if (fn === 'getAddresses') return [MINE]; throw fail('denied', 'rejected') } })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
    expect(sent).toEqual([])
  })
})

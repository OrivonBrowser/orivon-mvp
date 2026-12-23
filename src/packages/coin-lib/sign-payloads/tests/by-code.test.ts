import { describe, expect, it } from 'vitest'
import { payloadTypeFits, payloadTypesFor } from '../by-code.js'
import { DIGEST_ECDSA, DIGEST_SCHNORR } from '../../../../wallet/digest-check.js'
import { PAYLOAD_TYPES, isPayloadType } from '../index.js'

describe('the payload types of each crypto code', () => {
  it('names only types an Account knows how to sign', () => {
    for (const code of ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']) {
      expect(payloadTypesFor(code).length, code).toBeGreaterThan(0)
      for (const type of payloadTypesFor(code)) expect(isPayloadType(type), `${code} ${type}`).toBe(true)
    }
  })

  it('never lets a Crypto ask for a digest, which an Account signs without reading', () => {
    for (const code of ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1', 'XMR_0_1']) {
      expect(payloadTypeFits(code, DIGEST_ECDSA)).toBe(false)
      expect(payloadTypeFits(code, DIGEST_SCHNORR)).toBe(false)
    }
  })

  it('keeps one coin\'s types out of another\'s', () => {
    expect(payloadTypeFits('NOSTR_0_1', 'nostr-event')).toBe(true)
    expect(payloadTypeFits('NOSTR_0_1', 'eth-transaction')).toBe(false)
    expect(payloadTypeFits('ETH_0_1', 'eth-typed-data')).toBe(true)
    expect(payloadTypeFits('ETH_0_1', 'btc-psbt')).toBe(false)
    expect(payloadTypeFits('BTC_0_1', 'btc-bip322')).toBe(true)
    expect(payloadTypeFits('BTC_0_1', 'btc-bip137')).toBe(true)
    expect(payloadTypeFits('ETH_0_1', 'btc-bip137')).toBe(false)
    expect(payloadTypeFits('NOSTR_0_1', 'btc-bip137')).toBe(false)
    expect(payloadTypeFits('BTC_0_1', 'nostr-event')).toBe(false)
  })

  it('answers nothing for a code it has no handler for, or a name that is an object\'s own', () => {
    expect(payloadTypesFor('XMR_0_1')).toEqual([])
    expect(payloadTypesFor('constructor')).toEqual([])
    expect(payloadTypesFor('__proto__')).toEqual([])
  })

  it('leaves every type of the one list covered by some code or by a digest', () => {
    const covered = new Set(['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'].flatMap(payloadTypesFor))
    expect(PAYLOAD_TYPES.filter((type) => !covered.has(type)).sort()).toEqual([DIGEST_ECDSA, DIGEST_SCHNORR].sort())
  })
})

import { describe, expect, it } from 'vitest'
import { effectiveRisk, requiresCallConfirmation } from '../floors.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'

const CODE = 'BTC_0_1'
const registry = createOfficialRegistry()
const module = OFFICIAL_MODULES.find((found) => found.code === CODE)
const address = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu'
const call = (fn: string, args: unknown[]) => registry.checkCall(CODE, fn, args)

describe('BTC_0_1', () => {
  it('is a valid crypto module with the decoder it names', () => {
    expect(module).toBeDefined()
    expect(validateModule(module).ok).toBe(true)
    expect(module?.kind).toBe('crypto')
    expect(module?.decoder).toEqual({ kind: 'builtin', id: 'btc-0-1' })
    expect(Object.keys(module?.functions ?? {})).toEqual(['getAddresses', 'getAddressLists', 'buildTransaction', 'signTransaction', 'signMessage', 'swapRefundKey', 'signSwapRefund'])
  })

  it('asks each call of the sign group to be confirmed, at no less than the account floor', () => {
    const sign = module?.groups.sign
    expect(sign?.section).toBe('account')
    expect(registry.riskOf(CODE, 'sign')).toBe(effectiveRisk(sign?.risk ?? 0, 'account'))
    expect(registry.riskOf(CODE, 'sign')).toBeGreaterThanOrEqual(8)
    for (const fn of ['signTransaction', 'signMessage']) {
      const spec = module?.functions[fn]
      expect(spec?.effect, fn).toBe('account')
      expect(requiresCallConfirmation('account', spec?.effect ?? ''), fn).toBe(true)
    }
    expect(module?.groups.addresses?.section).toBe('addresses')
    expect(registry.riskOf(CODE, 'addresses')).toBeLessThan(registry.riskOf(CODE, 'sign') ?? 0)
  })

  it('keeps the swap refund to the browser: both groups are browser-only, and the signature asks for confirmation at the account floor', () => {
    expect(module?.groups['swap-key']?.browserOnly).toBe(true)
    expect(module?.groups.swap?.browserOnly).toBe(true)
    expect(registry.isBrowserOnly(CODE, 'swap-key')).toBe(true)
    expect(registry.isBrowserOnly(CODE, 'swap')).toBe(true)
    expect(registry.isBrowserOnly(CODE, 'sign')).toBe(false)
    expect(registry.needsConfirmation(CODE, 'signSwapRefund')).toBe(true)
    expect(registry.riskOf(CODE, 'swap')).toBeGreaterThanOrEqual(8)
    expect(call('swapRefundKey', [4]).ok).toBe(true)
    expect(call('swapRefundKey', [-1]).ok).toBe(false)
    expect(call('signSwapRefund', [new Uint8Array([1]), 4]).ok).toBe(true)
    expect(call('signSwapRefund', [new Uint8Array([1])]).ok).toBe(false)
    expect(call('signSwapRefund', [new Uint8Array([1]), 4, "m/84'/0'/0'/0/7"]).ok).toBe(true)
    expect(call('signSwapRefund', [new Uint8Array([1]), 4, 7]).ok).toBe(false)
    expect(call('signSwapRefund', [new Uint8Array([1]), 4, 'x'.repeat(65)]).ok).toBe(false)
    expect(call('signSwapRefund', [new Uint8Array([1]), 4, "m/84'/0'/0'/0/7", 'extra']).ok).toBe(false)
  })

  it('holds a call to its declared shape', () => {
    expect(call('getAddresses', []).ok).toBe(true)
    expect(call('getAddresses', [1]).ok).toBe(false)
    expect(call('signMessage', ['hello']).ok).toBe(true)
    expect(call('signMessage', [7]).ok).toBe(false)
    expect(call('signMessage', ['x'.repeat(65_537)]).ok).toBe(false)
    expect(call('signTransaction', [new Uint8Array([1, 2])]).ok).toBe(true)
    expect(call('signTransaction', [new Uint8Array(262_145)]).ok).toBe(false)
    const coin = { txid: 'a'.repeat(64), index: 0, sats: 50_000, address }
    expect(call('buildTransaction', [[{ address, amountSats: 1000 }, { data: '6869' }], 2.5, [coin]]).ok).toBe(true)
    expect(call('buildTransaction', [[{ address, amountSats: 0 }], 1, [coin]]).ok).toBe(false)
    expect(call('buildTransaction', [[{ address, amountSats: 1.5 }], 1, [coin]]).ok).toBe(false)
    expect(call('buildTransaction', [[{ address, amountSats: 1000 }], '1', [coin]]).ok).toBe(false)
    expect(call('buildTransaction', [[{ address, amountSats: 1000 }], 1, [{ ...coin, index: -1 }]]).ok).toBe(false)
    expect(call('buildTransaction', [[{ address, amountSats: 1000 }], 1]).ok).toBe(false)
  })

  it('checks an answer against its declared shape', () => {
    expect(registry.checkResult(CODE, 'signTransaction', { psbt: new Uint8Array([1]), txHex: null }).ok).toBe(true)
    expect(registry.checkResult(CODE, 'signTransaction', { psbt: new Uint8Array([1]), txHex: 'ab' }).ok).toBe(true)
    expect(registry.checkResult(CODE, 'signTransaction', { psbt: 'ab', txHex: null }).ok).toBe(false)
    expect(registry.checkResult(CODE, 'buildTransaction', { psbt: new Uint8Array([1]), feeSats: 100, changeSats: 0, changeAddress: null }).ok).toBe(true)
    expect(registry.checkResult(CODE, 'buildTransaction', { psbt: new Uint8Array([1]), feeSats: -1, changeSats: 0, changeAddress: null }).ok).toBe(false)
    expect(registry.checkResult(CODE, 'getAddresses', [address]).ok).toBe(true)
    expect(registry.checkResult(CODE, 'getAddresses', address).ok).toBe(false)
  })
})

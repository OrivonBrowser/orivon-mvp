import { describe, expect, it } from 'vitest'
import { runConformance } from '../../../../standards/conformance.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import type { SigningSource } from '../../../../wallet/crypto.js'
import { signBtcPayload } from '../../sign-payloads/btc.js'
import { createBtcCrypto } from '../../../wallet/btc/crypto.js'
import { BTC_CODE } from '../btc-code.js'
import { buildCall } from '../btc-build-call.js'
import { ECDSA_SCHEME } from '../btc-paths.js'
import { btcConformanceInvoke } from '../conformance.js'
import { BIP84, MASTER_FINGERPRINT, ownAddress, privateKeyAt, publicKeyAt } from './psbt-fixtures.js'

const module = OFFICIAL_MODULES.find((found) => found.code === BTC_CODE)
if (module === undefined) throw new Error('BTC_0_1 is not an official module')
const registry = createOfficialRegistry()
const LISTS = [
  { id: 'list-segwit', label: 'Native SegWit', format: 'p2wpkh', isDefault: true },
  { id: 'list-taproot', label: 'Taproot', format: 'p2tr', isDefault: false }
]
const from: SigningSource = { accountId: 'main', path: BIP84(0), scheme: ECDSA_SCHEME, address: ownAddress(BIP84(0), 'p2wpkh') }

function invoke (signs = true) {
  const crypto = createBtcCrypto({ getTransaction: async () => null })
  const signer = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path: string) => privateKeyAt(path) }
  return btcConformanceInvoke({
    crypto,
    from,
    lists: LISTS,
    keys: (request) => [{ scheme: request.scheme, path: request.path, publicKey: publicKeyAt(request.path) }],
    build: async (args, source) => await buildCall(args, source, { publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async () => null }),
    sign: async (request) => {
      const outcome = signs ? signBtcPayload(request, signer) : null
      return outcome !== null && outcome.ok ? outcome.signature : null
    }
  })
}

describe('the Bitcoin Crypto against the BTC_0_1 module', () => {
  it('passes every behaviour vector, three of them with an answer', async () => {
    const report = await runConformance(module, invoke())
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ ran: 7, passed: 7, answered: 3, skipped: 0 })
  })

  it('answers each function in the shape the module declares', async () => {
    const call = invoke()
    const addresses = await call('getAddresses', [])
    expect(addresses).toEqual([from.address])
    expect(registry.checkResult(BTC_CODE, 'getAddresses', addresses).ok).toBe(true)
    const lists = await call('getAddressLists', []) as { id: string, isDefault: boolean }[]
    expect(registry.checkResult(BTC_CODE, 'getAddressLists', lists).ok).toBe(true)
    expect(lists).toHaveLength(LISTS.length)
    expect(lists.filter((list) => list.isDefault).map((list) => list.id)).toEqual(['list-segwit'])
    const signature = await call('signMessage', ['Hello World'])
    expect(registry.checkResult(BTC_CODE, 'signMessage', signature).ok).toBe(true)
  })

  it('refuses with the codes the standard names', async () => {
    const call = invoke()
    await expect(call('buildTransaction', [[], 1, []])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('signTransaction', [new Uint8Array([0])])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('signMessage', [5])).rejects.toMatchObject({ code: 'invalid' })
    await expect(call('nothing', [])).rejects.toMatchObject({ code: 'unavailable' })
    await expect(invoke(false)('signMessage', ['Hello World'])).rejects.toMatchObject({ code: 'denied' })
  })
})

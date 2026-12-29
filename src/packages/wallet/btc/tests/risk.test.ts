// How the Bitcoin Crypto rates a request and what it cautions of, from the bytes an Account signs and the keys that say which outputs are the person's.
import { describe, expect, it } from 'vitest'
import { ECDSA_SCHEME } from '../../../coin-lib/btc/btc-paths.js'
import { messagePayload } from '../../../coin-lib/btc/message-frame.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, publicKeyAt } from '../../../coin-lib/btc/tests/psbt-fixtures.js'
import type { SpendInput } from '../../../coin-lib/btc/tests/psbt-fixtures.js'
import { createBtcRules } from '../provider.js'
import { btcRisk } from '../risk.js'

const rules = createBtcRules({ reader: () => async () => null }) as unknown as Record<string, (...args: unknown[]) => Promise<any>>
const keys = [BIP84(0), BIP84(0, 1)].map((path) => ({ scheme: ECDSA_SCHEME, path, publicKey: publicKeyAt(path) }))
const stranger = ownScript(BIP84(1000), 'p2wpkh')
const change = ownScript(BIP84(0, 1), 'p2wpkh')
const spend = (amount: bigint, extra: Partial<SpendInput> = {}): SpendInput => ({ script: ownScript(BIP84(0), 'p2wpkh'), amount, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT, ...extra })
const psbt = (inputs: SpendInput[], outputs: Array<{ script: Uint8Array, amount: bigint }>): Uint8Array => buildPsbt(inputs, outputs).bytes
const note = (text: string): Uint8Array => Uint8Array.from([0x6a, text.length, ...new TextEncoder().encode(text)])
const proof = (): Uint8Array => messagePayload(ownAddress(BIP84(0), 'p2wpkh'), new TextEncoder().encode('prove it'))
const paying = (): Uint8Array => psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }, { script: change, amount: 699_000n }])
const rate = (payload: Uint8Array, payloadType = 'btc-psbt'): number | null => btcRisk(payloadType, payload, 'mainnet', keys)
const cautions = async (payload: Uint8Array, payloadType = 'btc-psbt'): Promise<string[]> => {
  const request = { scheme: ECDSA_SCHEME, path: BIP84(0), payloadType, payload, context: { network: 'mainnet' } }
  const reply = await rules['read']!({ use: async () => null }, 'BTC_0_1', request, keys, {}, null)
  return reply.facts.chips.filter((chip: { kind: string }) => chip.kind === 'caution').map((chip: { text: string }) => chip.text)
}

describe('the risk of a Bitcoin request', () => {
  it('is High for a payment, and for a spend between the person\'s own addresses too', () => {
    expect(rate(paying())).toBe(8)
    expect(rate(psbt([spend(1_000_000n)], [{ script: change, amount: 999_000n }]))).toBeGreaterThanOrEqual(5)
  })

  it('is Severe for a transaction whose input amount is not proven', () => {
    expect(rate(psbt([spend(1_000_000n, { proof: false })], [{ script: stranger, amount: 300_000n }, { script: change, amount: 699_000n }]))).toBe(10)
  })

  it('is Medium for a message proof, and nothing for bytes that are not of the type named', () => {
    expect([rate(proof(), 'btc-bip322'), rate(proof(), 'btc-bip137')]).toEqual([5, 5])
    expect([rate(proof()), rate(paying(), 'btc-bip322'), rate(paying(), 'btc-bip137')]).toEqual([null, null, null])
  })
})

describe('the cautions of a Bitcoin reading', () => {
  it('say what a data output destroys and that the fee is very high', async () => {
    expect(await cautions(psbt([spend(1_000_000n)], [{ script: stranger, amount: 898_000n }, { script: note('burn'), amount: 100_000n }]))).toEqual(['0.001 BTC is destroyed by a data output'])
    expect(await cautions(psbt([spend(1_000_000n)], [{ script: stranger, amount: 300_000n }]))).toEqual(['the fee is very high'])
  })

  it('name inputs that contradict themselves, and say a fee that two lines flag only once', async () => {
    expect(await cautions(psbt([spend(1_000_000n, { txid: 'ab'.repeat(32) })], [{ script: stranger, amount: 900_000n }]))).toEqual(['the inputs contradict themselves, so nothing here can be trusted'])
    expect(await cautions(psbt([spend(1_000_000n)], [{ script: note('hi'), amount: 0n }]))).toEqual(['the fee is very high'])
  })

  it('are empty for a payment that warns of nothing, for a swap refund of such a PSBT and for a message', async () => {
    expect(await cautions(paying())).toEqual([])
    expect(await cautions(paying(), 'btc-swap-refund')).toEqual([])
    expect(await cautions(proof(), 'btc-bip322')).toEqual([])
  })
})

describe('a spend of a coin at the Taproot receive address', () => {
  const taproot = { scheme: 'bip340', path: BIP86(0), publicKey: publicKeyAt(BIP86(0)) }
  const own = [...keys, taproot]
  const toSelf = (): Uint8Array => psbt([spend(1_000_000n, { script: ownScript(BIP86(0), 'p2tr'), path: BIP86(0), kind: 'p2tr' })], [{ script: change, amount: 999_000n }])

  it('is High even between the person\'s own addresses, and is cautioned of with the coin and the address', async () => {
    expect(btcRisk('btc-psbt', toSelf(), 'mainnet', own)).toBeGreaterThanOrEqual(8)
    const reply = await rules['read']!({ use: async () => null }, 'BTC_0_1', { scheme: ECDSA_SCHEME, path: BIP86(0), payloadType: 'btc-psbt', payload: toSelf(), context: { network: 'mainnet' } }, own, {}, null)
    expect(reply.facts.chips[0]).toEqual({ kind: 'caution', text: 'A collectible on your Taproot address may move too' })
    expect(reply.facts.rows[0].value).toContain(ownAddress(BIP86(0), 'p2tr'))
  })

  it('says nothing of it for a coin at another address', async () => {
    expect(await cautions(paying())).toEqual([])
  })
})

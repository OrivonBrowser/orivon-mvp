import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { createBtcCrypto } from '../../../wallet/btc/crypto.js'
import type { AnsweredKey, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { signBtcPayload, type BtcSigner } from '../../sign-payloads/btc.js'
import { decodeAddress } from '../btc-address.js'
import { buildCall } from '../btc-build-call.js'
import { ECDSA_SCHEME } from '../btc-paths.js'
import { BIP84, BIP86, funding, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from './psbt-fixtures.js'

const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => privateKeyAt(path) }
const source = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh'): SigningSource => ({ accountId: 'main', path, scheme: ECDSA_SCHEME, address: ownAddress(path, kind) })

function deps (replies: Map<string, Uint8Array> = new Map()) {
  return { publicKey: async (_scheme: string, path: string) => publicKeyAt(path), getTransaction: async (txid: string) => replies.get(txid) ?? null }
}

describe('the call that builds a payment\'s transaction', () => {
  it('reads plain arguments, builds, and answers plain data that signs and finishes', async () => {
    const coin = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n }], 5)
    const from = source(BIP84(0))
    const to = ownAddress(BIP84(900), 'p2wpkh')
    const built = await buildCall([[{ address: to, amountSats: 40_000 }], 12, [{ txid: coin.txid, index: 0, sats: 100_000, address: from.address }]], from, deps(new Map([[coin.txid, coin.raw]])))
    expect(built.ok).toBe(true)
    if (!built.ok) return
    const result = built.result as { psbt: Uint8Array, feeSats: number, changeSats: number, changeAddress: string }
    expect(structuredClone(built.result)).toEqual(built.result)
    expect(result.feeSats + result.changeSats + 40_000).toBe(100_000)
    const crypto = createBtcCrypto({ getTransaction: async () => null })
    const operation = { name: 'signTransaction', args: [result.psbt] }
    const prepared = await crypto.prepare(operation, from)
    if (!prepared.ok) throw new Error('prepare failed')
    const signed = signBtcPayload(prepared.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    const keys: AnsweredKey[] = [BIP84(0), BIP84(0, 1)].map((path) => ({ scheme: ECDSA_SCHEME, path, publicKey: publicKeyAt(path) }))
    const finished = await crypto.finish(operation, prepared.carry, signed.signature, keys)
    if (!finished.ok) throw new Error('finish failed')
    const tx = Transaction.fromRaw(hex.decode((finished.result as { txHex: string }).txHex), { allowUnknownOutputs: true })
    expect(tx.getOutput(0).amount).toBe(40_000n)
    expect(hex.encode(tx.getOutput(0).script ?? new Uint8Array())).toBe(hex.encode(decodeAddress(to)?.script ?? new Uint8Array()))
  })

  it('refuses arguments of the wrong shape', async () => {
    const from = source(BIP84(0))
    const coin = { txid: 'a'.repeat(64), index: 0, sats: 100_000, address: from.address }
    const output = { address: ownAddress(BIP84(900), 'p2wpkh'), amountSats: 40_000 }
    const bad: PlainValue[][] = [
      [], [[output], 5], [[output], 5, [coin], 'extra'], ['x', 5, [coin]], [[output], 'x', [coin]], [[output], 5, 'x'],
      [[{ ...output, amountSats: '40000' }], 5, [coin]], [[{ ...output, extra: 1 }], 5, [coin]], [[{ address: output.address }], 5, [coin]],
      [[{ address: ownAddress(BIP84(900), 'p2wpkh', 'testnet'), amountSats: 40_000 }], 5, [coin]], [[{ address: 'nonsense', amountSats: 40_000 }], 5, [coin]],
      [[{ data: 'zz' }], 5, [coin]], [[{ data: '' }], 5, [coin]], [[{ data: '00' }, { data: '01' }], 5, [coin]],
      [[output], 5, [{ ...coin, extra: 1 }]], [[output], 5, [{ txid: coin.txid }]], [[output], 5, [5]], [[null], 5, [coin]], [[output, output.address], 5, [coin]]
    ]
    for (const [at, args] of bad.entries()) expect(await buildCall(args, from, deps()), String(at)).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('refuses when the chosen address does not agree with its path', async () => {
    const output = { address: ownAddress(BIP84(900), 'p2wpkh'), amountSats: 40_000 }
    const coin = { txid: 'a'.repeat(64), index: 0, sats: 100_000, address: ownAddress(BIP84(0), 'p2wpkh') }
    expect(await buildCall([[output], 5, [coin]], { ...source(BIP84(0)), address: ownAddress(BIP86(0), 'p2tr') }, deps())).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await buildCall([[output], 5, [coin]], { ...source(BIP84(0)), address: ownAddress(BIP84(0, 0, 1), 'p2wpkh', 'testnet') }, deps())).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await buildCall([[output], 5, [coin]], { ...source(BIP84(0)), address: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2' }, deps())).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('accepts a data output given as hexadecimal', async () => {
    const coin = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n }], 6)
    const from = source(BIP84(0))
    const built = await buildCall([[{ address: ownAddress(BIP84(900), 'p2wpkh'), amountSats: 40_000 }, { data: '68656c6c6f' }], 5, [{ txid: coin.txid, index: 0, sats: 100_000, address: from.address }]], from, deps(new Map([[coin.txid, coin.raw]])))
    expect(built.ok).toBe(true)
  })

  it('reads the funding transactions it proves its coins with through the reader it was given, and no other', async () => {
    const coin = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n }], 7)
    const from = source(BIP84(0))
    const read: string[] = []
    const reader = { publicKey: async (_scheme: string, path: string) => publicKeyAt(path), getTransaction: async (txid: string) => { read.push(txid); return txid === coin.txid ? coin.raw : null } }
    const built = await buildCall([[{ address: ownAddress(BIP84(900), 'p2wpkh'), amountSats: 40_000 }], 5, [{ txid: coin.txid, index: 0, sats: 100_000, address: from.address }]], from, reader)
    expect(built.ok).toBe(true)
    expect(read).toEqual([coin.txid])
  })
})

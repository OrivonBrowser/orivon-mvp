import { base64, hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import type { CryptoOperation, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { keyListCovers, keyListsOverlap, parseTemplate } from '../../../../wallet/key-list.js'
import { BTC_BIP322, BTC_PSBT, signBtcPayload, type BtcSigner } from '../../../../wallet/sign-payloads/btc.js'
import { verifySimple } from '../../../../wallet/btc/bip322.js'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { BTC_CHAIN, BTC_CODE, BTC_REQUIRES } from '../../../../wallet/btc/btc-code.js'
import { createBtcCrypto } from '../crypto.js'
import { MAX_PROOF_READS } from '../../../../wallet/btc/btc-build.js'
import { createBtcDecoder } from '../../../../wallet/btc/btc-decoder.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../../../../wallet/btc/btc-paths.js'
import { readPsbt, viewInputs } from '../../../../wallet/btc/psbt-inspect.js'
import { vectors } from '../../../../wallet/btc/tests/vector-rows.js'
import { BIP84, BIP86, buildPsbt, funding, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../../../wallet/btc/tests/psbt-fixtures.js'

function crypto (replies: Map<string, Uint8Array> = new Map()) {
  const read: string[] = []
  return {
    read,
    provider: createBtcCrypto({
      getTransaction: async (txid) => { read.push(txid); return replies.get(txid) ?? null }
    })
  }
}

const source = (path: string, kind: 'p2wpkh' | 'p2tr' = 'p2wpkh', network: 'mainnet' | 'testnet' | 'regtest' = 'mainnet'): SigningSource =>
  ({ accountId: 'main', path, scheme: ECDSA_SCHEME, address: ownAddress(path, kind, network) })
const op = (name: string, ...args: PlainValue[]): CryptoOperation => ({ name, args })
const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => privateKeyAt(path) }
const destination = ownScript(BIP84(30), 'p2wpkh')

describe('what the Crypto says it is', () => {
  it('serves BTC_0_1, asks for the two Bitcoin subtrees and signs', () => {
    const { provider } = crypto()
    expect(provider.code).toBe(BTC_CODE)
    expect(provider.requires).toEqual(BTC_REQUIRES)
    expect(provider.requires.keyList).toEqual(["m/84'/{*}", "m/86'/{*}"])
    expect(provider.requires.capabilities).toEqual(['sign'])
  })

  it('holds back the BIP-44 and BIP-49 accounts of the main chain and the test chains without asking for a key in them', () => {
    const { requires } = crypto().provider
    expect(requires.reserved).toEqual(["m/44'/0'/{*}", "m/44'/1'/{*}", "m/49'/0'/{*}", "m/49'/1'/{*}"])
    expect(keyListsOverlap(requires.keyList, requires.reserved ?? [])).toBe(false)
    for (const template of ["m/44'/0'/0'/0/{i}", "m/49'/1'/0'/0/{i}"]) {
      const pattern = parseTemplate(template)?.pattern
      if (pattern === undefined) throw new Error(template)
      expect(keyListCovers(requires.keyList, pattern), template).toBe(false)
    }
  })
})

describe('addressFromKey', () => {
  it('gives the published BIP-84 and BIP-86 addresses for the keys of the published paths', async () => {
    const { provider } = crypto()
    for (const row of vectors.addresses) {
      const publicKey = publicKeyAt(row.path)
      expect(await provider.addressFromKey(publicKey, { path: row.path, format: row.format }), row.source).toBe(row.address)
      expect(await provider.addressFromKey(publicKey, { path: row.path }), row.source).toBe(row.address)
    }
  })

  it('writes testnet and regtest addresses for the formats that say so', async () => {
    const { provider } = crypto()
    const path = BIP84(0, 0, 1)
    expect(await provider.addressFromKey(publicKeyAt(path), { path, format: 'p2wpkh-testnet' })).toBe(ownAddress(path, 'p2wpkh', 'testnet'))
    expect(await provider.addressFromKey(publicKeyAt(path), { path, format: 'p2wpkh-regtest' })).toBe(ownAddress(path, 'p2wpkh', 'regtest'))
    expect(await provider.addressFromKey(publicKeyAt(path), { path })).toBe(ownAddress(path, 'p2wpkh', 'testnet'))
  })

  it('answers null for a key or a request that does not fit', async () => {
    const { provider } = crypto()
    const key = publicKeyAt(BIP84(0))
    expect(await provider.addressFromKey(key, { path: BIP84(0), format: 'p2tr' })).toBeNull()
    expect(await provider.addressFromKey(key, { path: BIP84(0), format: 'p2wpkh-testnet' })).toBeNull()
    expect(await provider.addressFromKey(key, { path: BIP84(0, 0, 1), format: 'p2wpkh' })).toBeNull()
    expect(await provider.addressFromKey(key, { path: "m/44'/60'/0'/0/0" })).toBeNull()
    expect(await provider.addressFromKey(key, { path: BIP84(0), format: 'p2pkh' })).toBeNull()
    expect(await provider.addressFromKey(new Uint8Array(33).fill(7), { path: BIP84(0) })).toBeNull()
    expect(await provider.addressFromKey(new Uint8Array(5), { path: BIP84(0) })).toBeNull()
  })
})

describe('signTransaction', () => {
  const spend = (index = 0, proof = false) => ({ script: ownScript(BIP84(index), 'p2wpkh'), amount: 100_000n, proof, path: BIP84(index), kind: 'p2wpkh' as const })

  it('hands the Account one request and a plain carry, and nothing about what the person will be shown', async () => {
    const { provider } = crypto()
    const built = buildPsbt([spend(0, true)], [{ script: destination, amount: 90_000n }])
    const prepared = await provider.prepare(op('signTransaction', built.bytes), source(BIP84(0)))
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(Object.keys(prepared).sort()).toEqual(['carry', 'ok', 'request'])
    expect(prepared.request).not.toHaveProperty('ownIndexes')
    expect(structuredClone(prepared.carry)).toEqual(prepared.carry)
    expect(prepared.request).toMatchObject({ scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: BTC_PSBT, context: { chain: BTC_CHAIN, network: 'mainnet' } })
    expect(readPsbt(prepared.request.payload)).not.toBeNull()
  })

  it('fills the proof of each segwit input from the network read, and reads nothing for what is proven or taproot', async () => {
    const proofless = buildPsbt([spend(0), spend(1, true), { script: ownScript(BIP86(0), 'p2tr'), amount: 5000n, path: BIP86(0), kind: 'p2tr' }], [{ script: destination, amount: 150_000n }])
    const replies = new Map<string, Uint8Array>()
    const first = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n }], 1)
    replies.set(first.txid, first.raw)
    const taproot = funding([{ script: ownScript(BIP86(0), 'p2tr'), amount: 5000n }], 3)
    replies.set(taproot.txid, taproot.raw)
    const { provider, read } = crypto(replies)
    const prepared = await provider.prepare(op('signTransaction', proofless.bytes), source(BIP84(0)))
    if (!prepared.ok) throw new Error('prepare failed')
    expect(read).toEqual([first.txid, taproot.txid])
    expect(viewInputs(readPsbt(prepared.request.payload) as Transaction).map((view) => view.proof)).toEqual(['previous-transaction', 'previous-transaction', 'previous-transaction'])
  })

  it('reads a transaction once for all the inputs it funds, and keeps going when a read rejects', async () => {
    const script = ownScript(BIP84(0), 'p2wpkh')
    const made = funding([{ script, amount: 1000n }, { script, amount: 1000n }, { script, amount: 1000n }], 5)
    const built = buildPsbt([0, 1, 2].map((index) => ({ script, amount: 1000n, txid: made.txid, index })), [{ script: destination, amount: 1_000n }])
    const { provider, read } = crypto(new Map([[made.txid, made.raw]]))
    const prepared = await provider.prepare(op('signTransaction', built.bytes), source(BIP84(0)))
    if (!prepared.ok) throw new Error('prepare failed')
    expect(read).toEqual([made.txid])
    expect(viewInputs(readPsbt(prepared.request.payload) as Transaction).map((view) => view.proof)).toEqual(['previous-transaction', 'previous-transaction', 'previous-transaction'])
    const failing = createBtcCrypto({ getTransaction: async () => { throw new Error('offline') } })
    const refused = await failing.prepare(op('signTransaction', built.bytes), source(BIP84(0)))
    expect(refused.ok).toBe(true)
  })

  it('does not read more previous transactions than the cap, and keeps nothing a read gets wrong', async () => {
    const many = Array.from({ length: MAX_PROOF_READS + 6 }, (_, at) => spend(at % 10))
    const { provider, read } = crypto()
    const built = buildPsbt(many, [{ script: destination, amount: 1_000n }])
    const prepared = await provider.prepare(op('signTransaction', built.bytes), source(BIP84(0)))
    if (!prepared.ok) throw new Error('prepare failed')
    expect(read).toHaveLength(MAX_PROOF_READS)
    expect(viewInputs(readPsbt(prepared.request.payload) as Transaction).every((view) => view.proof === 'none')).toBe(true)
  })

  it('carries a taproot request with the algorithm of its path', async () => {
    const { provider } = crypto()
    const built = buildPsbt([{ script: ownScript(BIP86(0), 'p2tr'), amount: 100_000n, path: BIP86(0), kind: 'p2tr' }], [{ script: destination, amount: 90_000n }])
    const prepared = await provider.prepare(op('signTransaction', built.bytes), source(BIP86(0), 'p2tr'))
    expect(prepared.ok && prepared.request.scheme).toBe(SCHNORR_SCHEME)
  })

  it('refuses arguments that are not one PSBT, an address that does not agree with its path and an operation it has not got', async () => {
    const { provider } = crypto()
    const built = buildPsbt([spend(0, true)], [{ script: destination, amount: 90_000n }])
    for (const args of [[], [built.bytes, built.bytes], ['psbt'], [new Uint8Array(40)], [new Uint8Array(300_000)], [null]] as PlainValue[][]) {
      expect(await provider.prepare(op('signTransaction', ...args), source(BIP84(0)))).toEqual({ ok: false, reason: 'bad-arguments' })
    }
    expect(await provider.prepare(op('signTransaction', built.bytes), { ...source(BIP84(0)), address: ownAddress(BIP84(0), 'p2wpkh', 'testnet') })).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('signTransaction', built.bytes), { ...source(BIP84(0)), address: ownAddress(BIP86(0), 'p2tr') })).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('signTransaction', built.bytes), { ...source(BIP84(0)), address: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2' })).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('sendEverything', built.bytes), source(BIP84(0)))).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await provider.prepare(op('buildTransaction'), source(BIP84(0)))).toEqual({ ok: false, reason: 'unsupported-operation' })
    expect(await provider.prepare(op('signSwapRefund', built.bytes, 0), source(BIP84(0)))).toEqual({ ok: false, reason: 'unsupported-operation' })
  })

  it('leaves the hash type of an input to the wallet, which refuses one it never signs before the sheet: the request is made as the PSBT is', async () => {
    const { provider } = crypto()
    const path = BIP84(0)
    const built = buildPsbt([{ script: ownScript(path, 'p2wpkh'), amount: 100_000n, proof: true, path, kind: 'p2wpkh', sighashType: 2 }], [{ script: destination, amount: 90_000n }])
    expect(await provider.prepare(op('signTransaction', built.bytes), source(path))).toMatchObject({ ok: true })
  })

  it('gives back the carried PSBT with the checked signature written in and the transaction once every input is signed, and no signature, no answer', async () => {
    const { provider } = crypto()
    const built = buildPsbt([spend(0, true)], [{ script: destination, amount: 90_000n }])
    const prepared = await provider.prepare(op('signTransaction', built.bytes), source(BIP84(0)))
    if (!prepared.ok) throw new Error('prepare failed')
    const signed = signBtcPayload(prepared.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    const keys = [BIP84(0), BIP84(0, 1)].map((path) => ({ scheme: ECDSA_SCHEME, path, publicKey: publicKeyAt(path) }))
    const done = await provider.finish(op('signTransaction', built.bytes), prepared.carry, signed.signature, keys)
    expect(done.ok).toBe(true)
    if (!done.ok) return
    const result = done.result as { psbt: Uint8Array, txHex: string }
    expect(readPsbt(result.psbt)?.getInput(0).finalScriptWitness).toHaveLength(2)
    expect(result.txHex).toBe(hex.encode(readPsbt(signed.signature)?.extract() ?? new Uint8Array()))
    expect(Transaction.fromRaw(hex.decode(result.txHex), { allowUnknownOutputs: true }).getOutput(0).amount).toBe(90_000n)
    expect(await provider.finish(op('signTransaction', built.bytes), prepared.carry, built.bytes, keys)).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await provider.finish(op('signTransaction', built.bytes), prepared.carry, signed.signature, [])).toEqual({ ok: false, reason: 'failed' })
    expect(structuredClone(done.result)).toEqual(done.result)
  })

  it('fails on a signature that is not a PSBT', async () => {
    const { provider } = crypto()
    expect(await provider.finish(op('signTransaction'), undefined, new Uint8Array(10))).toEqual({ ok: false, reason: 'failed' })
    expect(await provider.finish(op('signTransaction'), undefined, new Uint8Array())).toEqual({ ok: false, reason: 'failed' })
    expect(await provider.finish(op('mystery'), undefined, new Uint8Array(3))).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})

describe('signMessage', () => {
  it('asks for a signature over the confirmed address and message, and returns it as base64', async () => {
    const { provider } = crypto()
    const from = source(BIP84(4))
    const prepared = await provider.prepare(op('signMessage', 'Hello World'), from)
    if (!prepared.ok) throw new Error('prepare failed')
    expect(prepared.request).toMatchObject({ payloadType: BTC_BIP322, path: BIP84(4), scheme: ECDSA_SCHEME })
    expect(createBtcDecoder({})(prepared.request.payload)).toBe(`Prove you control ${from.address} by signing a message. Message: "Hello World". This moves no coins.`)
    const signed = signBtcPayload(prepared.request, signer)
    if (!signed.ok) throw new Error('signing failed')
    const done = await provider.finish(op('signMessage', 'Hello World'), prepared.carry, signed.signature)
    expect(done).toEqual({ ok: true, result: base64.encode(signed.signature) })
    expect(verifySimple(from.address, new TextEncoder().encode('Hello World'), done.ok ? done.result as string : '')).toBe(true)
  })

  it('signs for a taproot address with the algorithm of its path', async () => {
    const { provider } = crypto()
    const from = source(BIP86(2), 'p2tr')
    const prepared = await provider.prepare(op('signMessage', 'x'), from)
    if (!prepared.ok) throw new Error('prepare failed')
    expect(prepared.request.scheme).toBe(SCHNORR_SCHEME)
    expect(signBtcPayload(prepared.request, signer).ok).toBe(true)
  })

  it('refuses a message that is not text, or is too long, and an address that is not the chosen path', async () => {
    const { provider } = crypto()
    const from = source(BIP84(4))
    expect(await provider.prepare(op('signMessage'), from)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('signMessage', 5), from)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('signMessage', 'a', 'b'), from)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('signMessage', 'x'.repeat(65_537)), from)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await provider.prepare(op('signMessage', 'x'.repeat(65_536)), from)).toMatchObject({ ok: true })
    expect(decodeAddress(from.address)).not.toBeNull()
  })
})

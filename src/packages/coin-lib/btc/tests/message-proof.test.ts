import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../../wallet/account.js'
import { signBtcPayload } from '../../sign-payloads/btc.js'
import type { BtcSigner } from '../../sign-payloads/btc.js'
import { btcPayloadRisk, decodeBtc } from '../btc-decoder.js'
import { ECDSA_SCHEME, SCHNORR_SCHEME } from '../btc-paths.js'
import { screenPsbt } from '../psbt-screen.js'
import type { GivenScript } from '../psbt-screen.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt, type Kind } from './psbt-fixtures.js'

const DATA_ONLY = Uint8Array.of(0x6a)
const signer: BtcSigner = { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => { const key = privateKeyAt(path); return key.length === 0 ? null : key } }
const request = (payload: Uint8Array, kind: Kind, path: string): SignRequest => ({ scheme: kind === 'p2tr' ? SCHNORR_SCHEME : ECDSA_SCHEME, path, payloadType: 'btc-psbt', payload, context: { chain: 'bitcoin', network: 'mainnet' } })

/** An input of no value and one empty data output: what a signature of proves a message, and pays nobody. */
const proof = (kind: Kind, path: string): Uint8Array =>
  buildPsbt([{ script: ownScript(path, kind), amount: 0n, proof: kind === 'p2wpkh', path, kind, fingerprint: MASTER_FINGERPRINT }], [{ script: DATA_ONLY, amount: 0n }]).bytes

describe('a transaction that is a message proof', () => {
  for (const [kind, path] of [['p2wpkh', BIP84(0)], ['p2tr', BIP86(0)]] as const) {
    it(`is not signed, listed or described as a payment (${kind})`, () => {
      const given: GivenScript = { address: ownAddress(path, kind), script: ownScript(path, kind), publicKey: publicKeyAt(path), path, signs: true }
      const bytes = proof(kind, path)
      expect(signBtcPayload(request(bytes, kind, path), signer)).toEqual({ ok: false, reason: 'unsupported' })
      expect(screenPsbt(bytes, undefined, [given], false)).toEqual({ ok: false, reason: 'message-proof' })
      expect(decodeBtc(bytes)).toBeNull()
      expect(btcPayloadRisk(bytes)).toBe('severe')
    })
  }

  it('leaves a payment that carries an empty data output as it was', () => {
    const spent = buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT }], [{ script: ownScript(BIP84(30), 'p2wpkh'), amount: 90_000n }, { script: DATA_ONLY, amount: 0n }])
    expect(signBtcPayload(request(spent.bytes, 'p2wpkh', BIP84(0)), signer).ok).toBe(true)
    expect(decodeBtc(spent.bytes)).toContain('Send ')
  })
})

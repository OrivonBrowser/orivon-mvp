// What the specs of an installed Account that signs Bitcoin share: the keys the fixture Account (test/apps/integrations/test-account/) is given to
// serve, a payment that spends a coin of the first of them, the signing the Account's device would do, and the reads of what the Account was asked.
// The fixture holds no key: the spec plays the device, so the spec decides what the Account answers, an honest signature or a lie.
import { secp256k1 } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { SigHash, Transaction } from '@scure/btc-signer'
import type { ElectronApplication } from 'playwright'
import { encodeAddress, hash160, scriptOfKey } from '../../../wallet/btc/btc-address.js'
import type { BtcNetwork } from '../../../wallet/btc/btc-address.js'
import { pathSegments } from '../../../wallet/btc/psbt-inspect.js'
import { digestV0, ecdsaOver, withPartial } from '../../../wallet/btc/tests/answer-fixtures.js'
import { BIP84, funding } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { derivePrivateKey, derivePublicKey } from '../../../wallet/keys/hd.js'
import { seedFromPhrase } from '../../../wallet/keys/mnemonic.js'
import { ECDSA_SCHEME } from '../../../wallet/keys/secp256k1.js'
import { signBtcPayload } from '../../../wallet/sign-payloads/btc.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { seam } from '../../../../test/integrations/channel-support.js'

/** The phrase of the Account's device: a BIP-39 test vector that no other spec holds a key of. */
const DEVICE_PHRASE = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
const SEED = seedFromPhrase(DEVICE_PHRASE)?.seed ?? new Uint8Array()
const publicKeyAt = (path: string): Uint8Array => derivePublicKey(SEED, path) ?? new Uint8Array()
/** The master fingerprint of the device's seed, which a PSBT names its keys by. */
const FINGERPRINT = new DataView(hash160(publicKeyAt('m')).buffer).getUint32(0)

/** The receive address of the site and the change address of its payments: the two keys the Account is asked for. */
export const RECEIVE_PATH = BIP84(0)
export const CHANGE_PATH = BIP84(0, 1)
export const RECEIVE_KEY = publicKeyAt(RECEIVE_PATH)
export const RECEIVE_SCRIPT = scriptOfKey(RECEIVE_KEY, 'p2wpkh') ?? new Uint8Array()
export const CHANGE_SCRIPT = scriptOfKey(publicKeyAt(CHANGE_PATH), 'p2wpkh') ?? new Uint8Array()
export const addressOf = (script: Uint8Array, network: BtcNetwork = 'mainnet'): string => encodeAddress(script, network) ?? ''

/** What the host of the Account was asked to sign, as its page reports it. */
export interface AskedToSign { readonly path: string, readonly payloadType: string, readonly payload: string, readonly context: Record<string, string>, readonly ownIndexes: number[] | null }

/** A coin of the receive address: the whole transaction that paid it, which proves its amount. */
export interface Coin { readonly txid: string, readonly index: number, readonly raw: Uint8Array, readonly amount: bigint }

/** A coin that a made-up transaction paid to the receive address. */
export function madeUpCoin (amount: bigint): Coin {
  const paid = funding([{ script: RECEIVE_SCRIPT, amount }], 11)
  return { txid: paid.txid, index: 0, raw: paid.raw, amount }
}

/** A PSBT that spends `coin` into `pay` and a change output that comes back to the person, the key of the input named as the device names it. */
export function paymentOf (coin: Coin, pay: { readonly address?: string, readonly script?: Uint8Array, readonly amount: bigint }, change: bigint, network: 'mainnet' | 'regtest' = 'mainnet'): Uint8Array {
  const tx = new Transaction()
  tx.addInput({
    txid: coin.txid,
    index: coin.index,
    sequence: 0xfffffffd,
    witnessUtxo: { script: RECEIVE_SCRIPT, amount: coin.amount },
    nonWitnessUtxo: coin.raw,
    bip32Derivation: [[RECEIVE_KEY, { fingerprint: FINGERPRINT, path: pathSegments(RECEIVE_PATH) ?? [] }]]
  })
  if (pay.script !== undefined) tx.addOutput({ script: pay.script, amount: pay.amount })
  else tx.addOutputAddress(pay.address ?? '', pay.amount, network === 'regtest' ? { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef } : undefined)
  tx.addOutput({ script: CHANGE_SCRIPT, amount: change })
  return tx.toPSBT(0)
}

/** The same PSBT with the first output paying more, as an Account that signs what it likes would sign it. */
export function withFirstOutputChanged (psbt: Uint8Array, amount: bigint): Uint8Array {
  const tx = Transaction.fromPSBT(psbt)
  tx.updateOutput(0, { amount })
  return tx.toPSBT(0)
}

/** The same PSBT with its first input naming `hashType`, as a page asks that wants a kind of signature the wallet signs none of, which the wallet refuses before it shows the payment. */
export function withFirstInputHashType (psbt: Uint8Array, hashType: number): Uint8Array {
  const tx = Transaction.fromPSBT(psbt)
  tx.updateInput(0, { sighashType: hashType })
  return tx.toPSBT(0)
}

/** The same PSBT with the key origin of its first input taken off: an input the wallet has no key to sign it by, which an Account that signs it anyway answers. */
export function withoutFirstInputOrigin (psbt: Uint8Array): Uint8Array {
  const tx = Transaction.fromPSBT(psbt)
  tx.updateInput(0, { bip32Derivation: undefined } as unknown as Parameters<Transaction['updateInput']>[1])
  return tx.toPSBT(0)
}

/**
 * What a device signs when it signs the transaction it was asked for, on the person's own input, in a way an honest signer never does: under the hash type `hashType`
 * (default: all), or with the high half of S (still a signature the key made, which the wallet refuses all the same). Written as a partial signature, the rest as asked.
 */
export function deviceSignsAwry (payload: Uint8Array, way: { readonly hashType?: number, readonly high?: boolean }): Uint8Array {
  const privateKey = derivePrivateKey(SEED, RECEIVE_PATH)
  if (privateKey === null) throw new Error('the device holds no key at the receive path')
  const hashType = way.hashType ?? SigHash.ALL
  const digest = digestV0(Transaction.fromPSBT(payload), 0, RECEIVE_KEY, hashType)
  return withPartial(payload, 0, RECEIVE_KEY, ecdsaOver(digest, privateKey, hashType, way.high === true))
}

/** What the device signs: the transaction in `psbt` with the signature of every input of its own, as the browser's own signer makes it. */
export function deviceSigns (asked: Pick<AskedToSign, 'path' | 'payloadType' | 'context'>, payload: Uint8Array): Uint8Array {
  const outcome = signBtcPayload({ scheme: ECDSA_SCHEME, path: asked.path, payloadType: asked.payloadType, payload, context: asked.context },
    { fingerprint: FINGERPRINT, privateKeyAt: (path) => derivePrivateKey(SEED, path) })
  if (!outcome.ok) throw new Error(`the device could not sign: ${outcome.reason}`)
  return outcome.signature
}

/** Whether input `at` of the raw transaction is signed by the receive key: a witness of a signature and that key, over the digest the transaction itself defines. */
export function inputIsSignedByReceiveKey (raw: Uint8Array, at: number, amount: bigint): boolean {
  const tx = Transaction.fromRaw(raw, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
  const input = tx.getInput(at)
  const [signature, key] = input.finalScriptWitness ?? []
  if (signature === undefined || key === undefined || (input.finalScriptWitness ?? []).length !== 2 || hex.encode(key) !== hex.encode(RECEIVE_KEY)) return false
  const scriptCode = Uint8Array.of(0x76, 0xa9, 0x14, ...hash160(RECEIVE_KEY), 0x88, 0xac)
  const digest = tx.preimageWitnessV0(at, scriptCode, signature[signature.length - 1] ?? 0, amount)
  return secp256k1.verify(secp256k1.Signature.fromDER(signature.subarray(0, signature.length - 1)).toCompactRawBytes(), digest, key, { prehash: false })
}

/** Gives the host of the Account the keys it serves, which are the device's public keys at the paths its sites ask. */
export async function giveKeys (app: ElectronApplication, principal: string): Promise<void> {
  await seam(app, 'start', principal)
  const keys = { [RECEIVE_PATH]: hex.encode(RECEIVE_KEY), [CHANGE_PATH]: hex.encode(publicKeyAt(CHANGE_PATH)) }
  await seam(app, 'call', principal, 'accountBitcoin', { keys })
}

/** What the host of `principal` was asked to sign, in order. */
export async function askedOf (app: ElectronApplication, principal: string): Promise<AskedToSign[]> {
  const state = await seam<{ bitcoin: { asked: AskedToSign[] } }>(app, 'call', principal, 'accountState')
  return state.bitcoin.asked
}

/** Waits for the `count`th request the host was asked to sign, and returns it. */
export async function waitAsked (app: ElectronApplication, principal: string, count: number): Promise<AskedToSign> {
  let found: AskedToSign | undefined
  const seen = await waitFor(async () => {
    found = (await askedOf(app, principal))[count - 1]
    return found !== undefined
  }, 20_000)
  if (!seen || found === undefined) throw new Error(`the Account was not asked for signature ${String(count)}`)
  return found
}

/** What the host answers to the signature it waits for. */
export async function answerWith (app: ElectronApplication, principal: string, answer: Uint8Array): Promise<void> {
  await seam(app, 'call', principal, 'accountBitcoin', { answer: hex.encode(answer) })
}

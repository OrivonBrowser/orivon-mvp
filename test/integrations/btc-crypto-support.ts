// What the specs that need a Bitcoin Crypto of a site share: the site that offers the fixture Crypto (`test/apps/integrations/btc-crypto-fixture/`), its install, the Replace that makes it the Crypto
// every Bitcoin call of the browser goes through, what its host was asked, and the keys of the fixture Account's device (`test/apps/integrations/test-account/`) for Bitcoin: the
// Account holds none, so a spec gives it the public keys it serves and plays the device that signs a payment. The Crypto is installed beside the one the build carries, which stays installed and idle.
import { secp256k1 } from '@noble/curves/secp256k1'
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import type { ElectronApplication, Page } from 'playwright'
import { testBtcCryptoSiteFiles } from '../apps/integrations/btc-crypto-fixture/site.mjs'
import { hash160 } from '../../src/packages/coin-lib/btc/btc-address.js'
import { BIP84, MASTER_FINGERPRINT, buildPsbt, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { signBtcPayload } from '../../src/packages/coin-lib/sign-payloads/btc.js'
import { readByLine } from '../support/confirm-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'
import { fixtureDoors } from './fixture-doors.js'
import { installSiteCrypto, siteCryptoState } from './site-crypto-support.js'

export const BTC_CRYPTO_SITE = 'btccrypto.eth'
export const BTC_CRYPTO_ORIGIN = `https://${BTC_CRYPTO_SITE}`
export const BTC_CRYPTO_PRINCIPAL = `integration:${BTC_CRYPTO_ORIGIN}#btc`
export const BTC_CRYPTO_NAME = 'Test Bitcoin'
/** The line of a sheet that names the fixture Crypto as the one that read the request: "Read by <name>, <level>". */
export const BTC_CRYPTO_READ_BY = readByLine(BTC_CRYPTO_NAME)

/** The first receive address of the device and the first change address, as the fixture Account is given them (the published BIP-39 test phrase's keys). */
export const BTC_RECEIVE_PATH = BIP84(0)
export const BTC_CHANGE_PATH = BIP84(0, 1)
/** The address the fixture Account gives for the first receive key, spelled as the fixture Crypto spells it. */
export const FIXTURE_BTC_ADDRESS = ownAddress(BTC_RECEIVE_PATH, 'p2wpkh')
/** The address of the change key. */
export const FIXTURE_BTC_CHANGE = ownAddress(BTC_CHANGE_PATH, 'p2wpkh')
/** A script nobody here holds a key of, which a payment of a spec pays. */
export const OUTSIDE_SCRIPT = Uint8Array.of(0, 20, ...new Uint8Array(20).fill(0x11))

/** What the host of the fixture Crypto says it was asked, and how it behaves. */
export interface BtcCryptoState {
  readonly calls: { readonly addressFromKey: number, readonly prepare: number, readonly read: number, readonly finish: number }
  /** The name of each call `prepare` was handed, in order. */
  readonly prepared: readonly string[]
  readonly behaviour: Record<string, boolean>
}

/** The files of the site that offers the fixture Crypto, with its tree declared as a site's is. */
export async function btcCryptoSite (options: Parameters<typeof testBtcCryptoSiteFiles>[0] = {}): Promise<Awaited<ReturnType<typeof withDeclaredTree>>> {
  return await withDeclaredTree(testBtcCryptoSiteFiles({ ...await fixtureDoors('bitcoin'), ...options }))
}

/** What the host of the fixture Crypto was asked, as its own page reports it. */
export async function btcCryptoState (app: ElectronApplication): Promise<BtcCryptoState> {
  return await siteCryptoState(app, BTC_CRYPTO_PRINCIPAL)
}

/**
 * Installs the fixture Crypto from its site (the rig was launched with `btcCrypto`) and makes it the Crypto that answers Bitcoin, as a person does on Integrations > Crypto: Make default, then
 * Replace. It is done before any site is connected, so the browser has no address to keep.
 */
export async function installBtcCrypto (app: ElectronApplication, chrome: Page): Promise<void> {
  await installSiteCrypto(app, chrome, { origin: BTC_CRYPTO_ORIGIN, id: 'btc', name: BTC_CRYPTO_NAME, code: 'BTC_0_1' })
}

/** One request the host of the Account was asked to sign, as its page reports it. */
export interface BtcAskedToSign { readonly path: string, readonly payloadType: string, readonly payload: string, readonly context: Record<string, string>, readonly ownIndexes: number[] | null }

/** The keys a device signs with: the master fingerprint of its seed, and the private key at a path. */
export interface BtcDevice { readonly fingerprint: number, readonly privateKeyAt: (path: string) => Uint8Array | null }

/** The device of the fixture Account: the published BIP-39 test phrase's keys. */
const FIXTURE_DEVICE: BtcDevice = { fingerprint: MASTER_FINGERPRINT, privateKeyAt }

/** Gives the host of the Account the public keys it serves for Bitcoin, by path; by default the first receive path and the first change path of the fixture device. */
export async function giveBitcoinKeys (app: ElectronApplication, principal: string, keys: Readonly<Record<string, Uint8Array>> = { [BTC_RECEIVE_PATH]: publicKeyAt(BTC_RECEIVE_PATH), [BTC_CHANGE_PATH]: publicKeyAt(BTC_CHANGE_PATH) }): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'accountBitcoin', { keys: Object.fromEntries(Object.entries(keys).map(([path, key]) => [path, hex.encode(key)])) })
}

/** What the host of `principal` was asked to sign for Bitcoin, in order. */
export async function btcAsked (app: ElectronApplication, principal: string): Promise<BtcAskedToSign[]> {
  return (await seam<{ bitcoin: { asked: BtcAskedToSign[] } }>(app, 'call', principal, 'accountState')).bitcoin.asked
}

/** Waits for the `count`th request the host was asked to sign, and returns it. */
export async function btcWaitAsked (app: ElectronApplication, principal: string, count: number): Promise<BtcAskedToSign> {
  let found: BtcAskedToSign | undefined
  const seen = await waitFor(async () => {
    found = (await btcAsked(app, principal))[count - 1]
    return found !== undefined
  }, 30_000)
  if (!seen || found === undefined) throw new Error(`the Account was not asked for Bitcoin signature ${String(count)}`)
  return found
}

/** What the host answers to the signature it waits for. */
export async function btcAnswerWith (app: ElectronApplication, principal: string, answer: Uint8Array): Promise<void> {
  await seam(app, 'call', principal, 'accountBitcoin', { answer: hex.encode(answer) })
}

/** What the device signs for `request`: the transaction in its payload with the signature of every input of its own, or the signature of a message, as the browser's own signer makes it. */
export function btcDeviceSigns (request: Pick<BtcAskedToSign, 'path' | 'payloadType' | 'payload' | 'context'>, scheme = 'secp256k1-ecdsa', device: BtcDevice = FIXTURE_DEVICE): Uint8Array {
  const outcome = signBtcPayload({ scheme, path: request.path, payloadType: request.payloadType, payload: hex.decode(request.payload), context: request.context }, { fingerprint: device.fingerprint, privateKeyAt: device.privateKeyAt })
  if (!outcome.ok) throw new Error(`the device could not sign: ${outcome.reason}`)
  return outcome.signature
}

/** Plays the device for the request the host is asked next after the `since` it had been asked before: waits for it, signs it as the device would and answers. Returns the request. */
export async function btcDeviceSignsOne (app: ElectronApplication, principal: string, since: number): Promise<BtcAskedToSign> {
  const asked = await btcWaitAsked(app, principal, since + 1)
  await btcAnswerWith(app, principal, btcDeviceSigns(asked))
  return asked
}

/** Whether input `at` of the raw transaction is signed by `key`: a witness of a signature and that key, over the digest the transaction itself defines for a coin of `amount` at that key's native segwit script. */
export function inputIsSignedByKey (raw: Uint8Array, at: number, amount: bigint, key: Uint8Array): boolean {
  const tx = Transaction.fromRaw(raw, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
  const input = tx.getInput(at)
  const [signature, signer] = input.finalScriptWitness ?? []
  if (signature === undefined || signer === undefined || (input.finalScriptWitness ?? []).length !== 2 || hex.encode(signer) !== hex.encode(key)) return false
  const scriptCode = Uint8Array.of(0x76, 0xa9, 0x14, ...hash160(key), 0x88, 0xac)
  const digest = tx.preimageWitnessV0(at, scriptCode, signature[signature.length - 1] ?? 0, amount)
  return secp256k1.verify(secp256k1.Signature.fromDER(signature.subarray(0, signature.length - 1)).toCompactRawBytes(), digest, signer, { prehash: false })
}

/** A payment of 90,000 sats to `OUTSIDE_SCRIPT` out of a coin of 100,000 at the receive key, with 9,000 coming back to the change key and the previous transaction attached, as a PSBT. */
export function btcPayment (): Uint8Array {
  return buildPsbt(
    [{ script: ownScript(BTC_RECEIVE_PATH, 'p2wpkh'), amount: 100_000n, path: BTC_RECEIVE_PATH, fingerprint: MASTER_FINGERPRINT, proof: true }],
    [{ script: OUTSIDE_SCRIPT, amount: 90_000n }, { script: ownScript(BTC_CHANGE_PATH, 'p2wpkh'), amount: 9_000n, path: BTC_CHANGE_PATH }]
  ).bytes
}

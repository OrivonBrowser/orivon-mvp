// A Bitcoin payment (`btc-psbt`) as the request a device is shown, and the answer it gives back as the PSBT the browser is handed. The browser
// names the keys it signs with in its own PSBT, with fingerprint zero. A signer signs whatever names its fingerprint, so this file
// writes the device's fingerprint on exactly the inputs the browser's own signer would sign (the receive or change key of the request's
// index, or the receive key of an `ownIndexes` entry, the key the input pays to), deletes the key origins of every other input, and
// writes it on the change output. The answer is checked in `btc-answer.js`; the browser checks it again.

import { SigHash, p2wpkh } from '../vendor/bitcoin.js'
import { Buffer, CryptoPSBT } from '../vendor/ur.js'
import { ECDSA, HARDENED, SCHNORR, parsePath, servedPath } from './key-list.js'
import { keyAt } from './keys.js'
import { MAX_PSBT_BYTES, originsOf, readPsbt, sameBytes, scriptOfKey, textOfPath, viewInput } from './psbt.js'

export const BTC_PSBT = 'btc-psbt'
export const CRYPTO_PSBT = 'crypto-psbt'
const KIND_OF_PURPOSE = { 44: 'pkh', 49: 'sh(wpkh)', 84: 'wpkh', 86: 'tr' }
const MAX_OWN_INDEXES = 100

/**
 * @typedef {object} Refusal why a request is not sent: the `reason` the Account answers, and a `detail` word for the problem report
 * @property {false} ok
 * @property {'unsupported' | 'path-not-served' | 'payload-too-large' | 'failed'} reason
 * @property {string} detail
 */
/**
 * @typedef {object} Prepared a request ready for the device
 * @property {true} ok
 * @property {{ toCBOR: () => Uint8Array }} item the `crypto-psbt` to show
 * @property {Uint8Array} sent the PSBT the device is shown
 * @property {Uint8Array} original the browser's own PSBT, which the answer is written into
 * @property {Array<{ index: number, kind: string, path: string, publicKey: Uint8Array, script: Uint8Array }>} signs the inputs the device is asked to sign
 */
/** @returns {Refusal} */
const stop = (reason, detail) => ({ ok: false, reason, detail })

/** `m/84'/0'/0'/0/5` as its parts, or null for a path that is not one address of a BIP-44, 49, 84 or 86 account. */
export function parseBtcPath (path) {
  const steps = parsePath(path)
  if (steps === null || steps.length !== 5) return null
  const [purpose, coin, account, chain, index] = steps
  const kind = Object.hasOwn(KIND_OF_PURPOSE, purpose.index) ? KIND_OF_PURPOSE[purpose.index] : undefined
  if (kind === undefined || !purpose.hardened || !coin.hardened || !account.hardened || chain.hardened || index.hardened) return null
  if (coin.index > 1 || chain.index > 1) return null
  return { purpose: purpose.index, kind, coin: coin.index, account: account.index, chain: chain.index, index: index.index }
}

/** The distinct indexes of a request's `ownIndexes` (none when absent), or null when it is not a list of at most 100 of them. */
function readOwnIndexes (value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_OWN_INDEXES) return null
  for (let at = 0; at < value.length; at += 1) if (!Number.isSafeInteger(value[at]) || value[at] < 0 || value[at] >= HARDENED) return null
  return [...new Set(value)]
}

/**
 * Whether the transaction is what a signed message is made over (BIP-322): one output worth nothing that is a bare OP_RETURN, and an input
 * worth nothing. A signature of it proves a message under this key, which the device shows as a payment and never as the message, so it is
 * not signed as a payment; a message is asked for as one (btc-bip322.js).
 */
function isMessageProof (tx, views) {
  if (tx.outputsLength !== 1) return false
  const { amount, script } = tx.getOutput(0)
  return amount === 0n && script?.length === 1 && script[0] === 0x6a && views.some((view) => view.amount === 0n)
}

const sighashAllowed = (kind, type) => type === undefined || (kind === 'tr' ? type === SigHash.DEFAULT || type === SigHash.ALL : type === SigHash.ALL)

/**
 * The key an origin names, when it is one the browser's own signer would use for this request: the device's fingerprint (or zero), a path of
 * the request's own purpose, coin and account at the request's index or, on the receive chain, an index the request names, and the key
 * derived there is the key the origin names and the one whose script the input or output pays to.
 */
function ownKey (entry, script, context) {
  const { account, parts, indexes, fingerprint } = context
  if (entry.fingerprint !== 0 && entry.fingerprint !== fingerprint) return null
  const path = textOfPath(entry.path)
  const at = path === null ? null : parseBtcPath(path)
  if (at === null || at.purpose !== parts.purpose || at.coin !== parts.coin || at.account !== parts.account) return null
  if (at.index !== parts.index && !(at.chain === 0 && indexes.has(at.index))) return null
  const key = keyAt(account, ECDSA, path)
  if (!key.ok) return null
  const named = parts.kind === 'tr' ? key.publicKey.subarray(1) : key.publicKey
  if (!sameBytes(entry.publicKey, named) || !sameBytes(scriptOfKey(parts.kind, key.publicKey), script)) return null
  return { path: entry.path, publicKey: key.publicKey, script }
}

const firstOwn = (entries, script, context) => {
  for (const entry of entries) {
    const found = ownKey(entry, script, context)
    if (found !== null) return found
  }
  return null
}

/** The key origin a device is shown for an own key: its fingerprint, and the full path (as the PSBT's numbers). */
export function originFor (own, kind, fingerprint) {
  const der = { fingerprint, path: own.path }
  if (kind !== 'tr') return { bip32Derivation: [[own.publicKey, der]], ...(kind === 'sh(wpkh)' ? { redeemScript: p2wpkh(own.publicKey).script } : {}) }
  const internal = own.publicKey.subarray(1)
  return { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der }]] }
}

const NO_ORIGINS = { bip32Derivation: undefined, tapBip32Derivation: undefined }

/**
 * The request for the device, or why there is none. `ok: false` carries the `reason` the Account answers and a `detail` word for the
 * problem report. Nothing is asked of the device when a rule of the browser's own signer would refuse the request.
 * @param {{ fingerprint: string, keys: object[] }} account a stored account
 * @param {{ scheme: string, path: string, payload: Uint8Array, ownIndexes?: unknown }} request
 * @returns {Refusal | Prepared}
 */
export function prepareBtcPsbt (account, request) {
  const parts = parseBtcPath(request.path)
  if (request.scheme !== ECDSA && request.scheme !== SCHNORR) return stop('unsupported', 'scheme')
  if (parts === null || !servedPath(request.scheme, request.path)) return stop('path-not-served', 'path')
  if (request.scheme !== (parts.kind === 'tr' ? SCHNORR : ECDSA)) return stop('unsupported', 'scheme-of-kind')
  const named = readOwnIndexes(request.ownIndexes)
  if (named === null) return stop('path-not-served', 'own-indexes')
  if (request.payload instanceof Uint8Array && request.payload.length > MAX_PSBT_BYTES) return stop('payload-too-large', 'psbt-size')
  const tx = readPsbt(request.payload)
  if (tx === null) return stop('failed', 'unreadable')
  const { kind } = parts
  // A script-path spend is the swap refund's alone: the keys of the account's addresses sign by the key path, whatever leaf a PSBT carries.
  const inputs = Array.from({ length: tx.inputsLength }, (_, at) => tx.getInput(at))
  if (inputs.some((input) => input.tapLeafScript !== undefined && input.tapLeafScript.length > 0)) return stop('unsupported', 'script-path')
  const views = inputs.map((_, at) => viewInput(tx, at))
  if (views.some((view) => view.contradictory)) return stop('failed', 'contradictory-prevout')
  if (isMessageProof(tx, views)) return stop('unsupported', 'message-proof')
  // A Taproot signature commits to the amount and script of every input, so each must be there to be committed to.
  if (kind === 'tr' && views.some((view) => view.script === null)) return stop('failed', 'missing-prevout')

  const fingerprint = Number.parseInt(account.fingerprint, 16)
  const context = { account, parts, indexes: new Set(named), fingerprint }
  const originsKey = kind === 'tr' ? 'taproot' : 'ecdsa'
  const signs = []
  for (const view of views) {
    const input = inputs[view.index]
    const own = view.script === null ? null : firstOwn(originsOf(input)[originsKey], view.script, context)
    if (own === null) continue
    if (!sighashAllowed(kind, view.sighashType)) return stop('unsupported', 'sighash')
    if (view.proof !== 'previous-transaction' && !(kind === 'tr' && view.proof === 'taproot-commitment')) return stop('failed', 'unproven-amount')
    if (kind === 'tr' && input.tapMerkleRoot !== undefined && input.tapMerkleRoot.length > 0) return stop('unsupported', 'script-tree')
    if (kind === 'tr' && input.tapInternalKey !== undefined && !sameBytes(input.tapInternalKey, own.publicKey.subarray(1))) return stop('unsupported', 'foreign-internal-key')
    signs.push({ index: view.index, kind, ...own })
  }
  if (signs.length === 0) return stop('failed', 'nothing-to-sign')

  for (let at = 0; at < tx.inputsLength; at += 1) {
    const own = signs.find((sign) => sign.index === at)
    // Two calls: an origin written beside the one it replaces is merged with it, and the fingerprint would disagree.
    tx.updateInput(at, NO_ORIGINS, true)
    if (own !== undefined) tx.updateInput(at, originFor(own, kind, fingerprint), true)
  }
  for (let at = 0; at < tx.outputsLength; at += 1) {
    const output = tx.getOutput(at)
    const own = output.script === undefined ? null : firstOwn(originsOf(output)[originsKey], output.script, context)
    tx.updateOutput(at, NO_ORIGINS, true)
    if (own !== null) tx.updateOutput(at, originFor(own, kind, fingerprint), true)
  }

  const sent = tx.toPSBT(0)
  const item = new CryptoPSBT(Buffer.from(sent))
  return { ok: true, item, sent, original: request.payload, signs }
}

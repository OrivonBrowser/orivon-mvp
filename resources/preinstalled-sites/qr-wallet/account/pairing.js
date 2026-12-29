// What a signing device shows to connect, read into one shape: the device's fingerprint, what it calls itself, and the extended public
// keys the Account can serve. Three codes carry them: `crypto-hdkey` (one key), `crypto-account` (a fingerprint and an output descriptor
// per key) and `crypto-multi-accounts` (a fingerprint and several keys). A code that holds a private key, or a key that does not say
// whose it is or where it comes from, is refused whole; a key of another coin or another shape is left out and listed in `skipped`. A key
// that goes on from another key of the same code by unhardened steps is held to that key, not to its own depth: it must be what the other
// key derives, or the code is refused, and when it is, it adds nothing and is left out as `derived-from-another-key`.

import { bytesToHex, secp256k1 } from '../vendor/bitcoin.js'
import { CryptoHDKey, CryptoMultiAccounts, DataItem, extend } from '../vendor/ur.js'
import { keyAddresses } from './addresses.js'
import { HIDDEN_CHARACTERS } from './hidden-characters.js'
import { ECDSA, kindOf, pathText, servedUnder } from './key-list.js'
import { deriveFrom } from './keys.js'
// Loading the codec registers the CBOR tags a pairing code uses that the registry predates.
import './ur-codec.js'

const MAX_OUTPUTS = 64
const MAX_NAME = 40
/** What a device is called when its code gives no name. */
export const DEFAULT_NAME = 'QR signer'
/** The script of an output descriptor, by its CBOR tag (BCR-2020-010). */
const SCRIPTS = { 400: 'sh', 401: 'wsh', 402: 'pk', 403: 'pkh', 404: 'wpkh', 405: 'combo', 406: 'multi', 407: 'sortedmulti', 408: 'raw', 409: 'tr' }
const HDKEY_TAG = 303
/** BCR-2020-010 tags each output of an account with `crypto-output`; the registry's own writer leaves it out, and both are read. */
const OUTPUT_TAG = 308
/** The scripts each Bitcoin key kind is for. */
const SCRIPT_OF = { pkh: ['pkh'], 'sh(wpkh)': ['sh', 'wpkh'], wpkh: ['wpkh'], tr: ['tr'] }

export class PairingError extends Error {
  /**
   * @param {string} code a word for the test; `message` is for the person
   * @param {string | null} [path] the path of the key the refusal is about, for the problem report: a path is no secret, a key never goes here
   */
  constructor (code, message, path = null) {
    super(message)
    this.name = 'PairingError'
    this.code = code
    this.path = path
  }
}

/** A device chooses its own words and the panel shows them, so no character of theirs may draw as nothing. */
const text = (value, max) => {
  if (typeof value !== 'string') return undefined
  const clean = value.replace(HIDDEN_CHARACTERS, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
  return clean === '' ? undefined : clean
}

// All zeros is how the registry reads a fingerprint the code left out, so it is no fingerprint.
const fingerprintOf = (bytes) => (bytes === undefined || bytes.length !== 4 || bytes.every((byte) => byte === 0) ? undefined : bytesToHex(bytes))
const fingerprintOfNumber = (number) => (Number.isInteger(number) && number > 0 && number <= 0xffffffff ? number.toString(16).padStart(8, '0') : undefined)

/** One key of a code, as the code gave it, with the script its output descriptor wraps it in (none for a bare key). */
const entry = (hd, scripts) => ({ hd, scripts })

function readHdKeyCode (cbor) {
  const hd = CryptoHDKey.fromCBOR(cbor)
  const fingerprint = fingerprintOf(hd.getOrigin()?.getSourceFingerprint())
  return { fingerprint, device: { name: text(hd.getName(), MAX_NAME) }, entries: [entry(hd)], skipped: [] }
}

function readMultiAccountsCode (cbor) {
  const code = CryptoMultiAccounts.fromCBOR(cbor)
  const keys = code.getKeys()
  if (!Array.isArray(keys) || keys.length > MAX_OUTPUTS) throw new PairingError('too-many', 'This code holds more keys than the QR Wallet reads')
  return {
    fingerprint: fingerprintOf(code.getMasterFingerprint()),
    device: { name: text(code.getDevice(), MAX_NAME), firmware: text(code.getVersion(), MAX_NAME) },
    entries: keys.map((hd) => entry(hd)),
    skipped: []
  }
}

/** The registry's own reader of an output does not know Taproot, which a QR signer's BIP-86 key is wrapped in, so the wrappers are read here. */
function readOutput (item) {
  const scripts = []
  let current = item
  while (current instanceof DataItem && (current.getTag() === OUTPUT_TAG || Object.hasOwn(SCRIPTS, current.getTag()))) {
    if (current.getTag() !== OUTPUT_TAG) scripts.push(SCRIPTS[current.getTag()])
    current = current.getData()
  }
  if (!(current instanceof DataItem) || current.getTag() !== HDKEY_TAG) return { scripts, hd: undefined }
  return { scripts, hd: CryptoHDKey.fromDataItem(current) }
}

function readAccountCode (cbor) {
  const map = extend.decodeToDataItem(cbor).getData()
  const items = map?.[2]
  if (!Array.isArray(items) || items.length > MAX_OUTPUTS) throw new PairingError('unreadable', 'This code holds no keys the QR Wallet can read')
  const entries = []
  const skipped = []
  for (const item of items) {
    const { scripts, hd } = readOutput(item)
    if (hd === undefined) skipped.push({ path: null, reason: 'not-an-extended-key' })
    else entries.push(entry(hd, scripts))
  }
  return { fingerprint: fingerprintOfNumber(map[1]), device: {}, entries, skipped }
}

const READERS = { 'crypto-hdkey': readHdKeyCode, 'crypto-account': readAccountCode, 'crypto-multi-accounts': readMultiAccountsCode }

/** The origin path of a key as segments, or null when the key has none a pairing can use. */
function originPath (hd) {
  const components = hd.getOrigin()?.getComponents()
  if (components === undefined || components.some((step) => step.isWildcard())) return null
  return components.map((step) => ({ index: step.getIndex(), hardened: step.isHardened() }))
}

/** The key as a record the store keeps, or a refusal that names `path`. */
function keyRecord (hd, path, kind) {
  const key = hd.getKey()
  const chainCode = hd.getChainCode()
  if (key.length === 33 && key[0] === 0) throw new PairingError('private-key', 'This code holds a private key. The QR Wallet reads public keys only')
  try {
    if (key.length !== 33) throw new Error('not a compressed key')
    secp256k1.ProjectivePoint.fromHex(key)
  } catch {
    throw new PairingError('bad-key', 'A key in this code is not a valid public key', path)
  }
  if (chainCode === undefined || chainCode.length !== 32) throw new PairingError('no-chain-code', 'A key in this code has no chain code, so no address can be derived from it', path)
  return { path, publicKey: bytesToHex(key), chainCode: bytesToHex(chainCode), kind }
}

/**
 * Reads a finished pairing code.
 * @param {{ type: string, cbor: Uint8Array }} code what the decoder of `ur-codec.js` finished: a version 1 type name and its CBOR
 * @returns {{ fingerprint: string, device: { name: string, firmware?: string }, keys: Array<{ path: string, publicKey: string, chainCode: string, kind: string }>, skipped: Array<{ path: string | null, reason: string }> }}
 * @throws {PairingError}
 */
export function readPairing (code) {
  const read = Object.hasOwn(READERS, code?.type) ? READERS[code.type] : undefined
  if (read === undefined) throw new PairingError('not-pairing', 'This code does not connect a device')
  try {
    return pairingOf(read(code.cbor))
  } catch (error) {
    // The registry throws what it likes at a code that is not what it says: all of it is a code that cannot be read.
    if (error instanceof PairingError) throw error
    throw new PairingError('unreadable', 'This code could not be read as a device to connect')
  }
}

/** Whether the key at `segments` goes on from the key at `above` by unhardened steps only, the one case where one is derived from the other. */
const goesOn = (segments, above) => above.length < segments.length &&
  above.every((step, at) => step.index === segments[at].index && step.hardened === segments[at].hardened) &&
  segments.slice(above.length).every((step) => !step.hardened)

function pairingOf (found) {
  if (!found.entries.every(({ hd }) => hd.getKey() instanceof Uint8Array)) throw new PairingError('unreadable', 'This code could not be read as a device to connect')
  for (const { hd } of found.entries) {
    // The registry reads a master key as such: the root of a seed, which no pairing code may carry.
    if (hd.isMaster() || hd.isPrivateKey()) throw new PairingError('private-key', 'This code holds a private key. The QR Wallet reads public keys only')
  }
  // The device's fingerprint is the code's own, or else the one its keys name; a key that names another is not of this device.
  const owns = found.entries.map(({ hd }) => fingerprintOf(hd.getOrigin()?.getSourceFingerprint()))
  const fingerprint = found.fingerprint ?? owns.find((own) => own !== undefined)
  if (fingerprint === undefined) throw new PairingError('no-fingerprint', 'This code does not say which device it comes from')
  if (owns.some((own) => own !== undefined && own !== fingerprint)) throw new PairingError('fingerprint-mismatch', 'The keys in this code do not all come from one device')
  const skipped = [...found.skipped]
  const usable = []
  for (const { hd, scripts } of found.entries) {
    const segments = originPath(hd)
    if (segments === null) {
      skipped.push({ path: null, reason: 'no-origin' })
      continue
    }
    const path = pathText(segments)
    const kind = kindOf(path)
    if (!servedUnder(ECDSA, path)) {
      skipped.push({ path, reason: 'path-not-served' })
      continue
    }
    if (kind !== 'ethereum' && scripts !== undefined && scripts.join() !== SCRIPT_OF[kind].join()) {
      skipped.push({ path, reason: 'script-not-served' })
      continue
    }
    usable.push({ hd, path, segments, kind })
  }
  // A key goes after every key it goes on from, so that each is held to the one that holds it.
  usable.sort((a, b) => a.segments.length - b.segments.length)
  const keys = new Map()
  for (const { hd, path, segments, kind } of usable) {
    const above = [...keys.values()].find((held) => goesOn(segments, held.segments))
    if (above !== undefined) {
      // Its own depth is not read: a device may declare the depth of the key it was derived from. What it must be is what that key derives.
      const derived = deriveFrom(above.record, path)
      if (derived === null || bytesToHex(derived.publicKey) !== bytesToHex(hd.getKey())) {
        throw new PairingError('conflict', "A key in this code is not what the key it comes from gives: the device's code is not trusted", path)
      }
      if (!skipped.some((skip) => skip.path === path)) skipped.push({ path, reason: 'derived-from-another-key' })
      continue
    }
    // Only a key the Account will use is held to its own words: other coins' keys carry depths of their own conventions.
    const depth = hd.getOrigin().getDepth()
    if (depth !== undefined && depth !== segments.length) throw new PairingError('depth-mismatch', "A key in this code has a depth that does not match its path: the device's code is not trusted", path)
    const record = keyRecord(hd, path, kind)
    // The person checks every key that is kept by an address of it, so one with none to show is not kept.
    if (keyAddresses([record]).length === 0) {
      skipped.push({ path, reason: 'no-address' })
      continue
    }
    const same = keys.get(path)
    if (same !== undefined && (same.record.publicKey !== record.publicKey || same.record.chainCode !== record.chainCode)) throw new PairingError('conflict', 'This code gives two different keys for one path', path)
    keys.set(path, { record, segments })
  }
  if (keys.size === 0) throw new PairingError('no-usable-keys', 'This device shared no key the QR Wallet can use')
  const { name, firmware } = found.device
  return {
    fingerprint,
    device: { name: name ?? DEFAULT_NAME, ...(firmware === undefined ? {} : { firmware }) },
    keys: [...keys.values()].map(({ record }) => record).sort((a, b) => (a.path < b.path ? -1 : 1)),
    skipped
  }
}

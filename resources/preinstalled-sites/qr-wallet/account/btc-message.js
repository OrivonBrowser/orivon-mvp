// What a Bitcoin message request names and which key of this account it asks for: the browser's frame (an address, a line feed, the
// message), the address as the script it pays to, and the key at the request's path, held to that address. BIP-322 and BIP-137 both start
// here, so that the key a device is asked to sign with is one rule in one place: the key at the path, whose own address is the one named.

import { Address, NETWORK, OutScript, TEST_NETWORK } from '../vendor/bitcoin.js'
import { parseBtcPath } from './btc-request.js'
import { ECDSA, SCHNORR, servedPath } from './key-list.js'
import { keyAt } from './keys.js'
import { sameBytes, scriptOfKey } from './psbt.js'

/** The longest message the browser asks to sign. */
export const MAX_MESSAGE_BYTES = 65_536
const NEWLINE = 0x0a
/** The longest address text read: the longest address of any network is 64 characters, and a longer string is no address worth decoding. */
const MAX_ADDRESS_CHARS = 100
const REGTEST = { ...TEST_NETWORK, bech32: 'bcrt' }
/** The networks an address may be of, by the coin type of the paths of its keys. */
const NETWORKS = [{ coin: 0, network: NETWORK }, { coin: 1, network: TEST_NETWORK }, { coin: 1, network: REGTEST }]
const KIND_OF_TYPE = { pkh: 'pkh', sh: 'sh(wpkh)', wpkh: 'wpkh', tr: 'tr' }

/** @returns {{ ok: false, reason: 'unsupported' | 'path-not-served' | 'failed', detail: string }} */
const stop = (reason, detail) => ({ ok: false, reason, detail })

/**
 * The address and the message of the browser's frame: the address, a line feed, then the message bytes. Null when the bytes are not
 * that frame (no address, an address that is not UTF-8, a message over the browser's limit).
 * @param {unknown} payload
 * @returns {{ address: string, message: Uint8Array } | null}
 */
export function readFrame (payload) {
  if (!(payload instanceof Uint8Array)) return null
  const split = payload.indexOf(NEWLINE)
  if (split < 1 || payload.length - split - 1 > MAX_MESSAGE_BYTES) return null
  try {
    return { address: new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(0, split)), message: payload.subarray(split + 1) }
  } catch {
    return null
  }
}

/**
 * What an address stands for: the script it pays to, the coin type of its network, and the kind of key it belongs to (`pkh`, `sh(wpkh)`,
 * `wpkh`, `tr`; `wsh` and the rest have no key of this account's). Null when it is no address of a network the browser knows.
 * @param {string} text
 * @returns {{ coin: number, script: Uint8Array, kind: string | null } | null}
 */
export function readAddress (text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_ADDRESS_CHARS) return null
  for (const { coin, network } of NETWORKS) {
    try {
      const decoded = Address(network).decode(text)
      return { coin, script: OutScript.encode(decoded), kind: Object.hasOwn(KIND_OF_TYPE, decoded.type) ? KIND_OF_TYPE[decoded.type] : null }
    } catch {
      // Not an address of this network.
    }
  }
  return null
}

/**
 * The key that signs a Bitcoin message request, or why there is none. `kinds` are the kinds of address the scheme signs for: an address of
 * another kind is `unsupported`, a path or a key that is not the address's own is `path-not-served`, and a frame that is not one is
 * `failed`. Nothing is asked of a device before this passes.
 * @param {{ keys: object[] }} account
 * @param {{ scheme: string, path: string, payload: Uint8Array }} request
 * @param {readonly string[]} kinds
 * @returns {{ ok: true, address: string, message: Uint8Array, kind: string, path: string, publicKey: Uint8Array, script: Uint8Array } | ReturnType<typeof stop>}
 */
export function messageKey (account, request, kinds) {
  const frame = readFrame(request.payload)
  const address = frame === null ? null : readAddress(frame.address)
  if (frame === null || address === null) return stop('failed', 'unreadable')
  if (address.kind === null || !kinds.includes(address.kind)) return stop('unsupported', 'address-kind')
  if (request.scheme !== ECDSA && request.scheme !== SCHNORR) return stop('unsupported', 'scheme')
  const parts = parseBtcPath(request.path)
  if (parts === null || !servedPath(request.scheme, request.path)) return stop('path-not-served', 'path')
  if (request.scheme !== (parts.kind === 'tr' ? SCHNORR : ECDSA)) return stop('unsupported', 'scheme-of-kind')
  if (parts.kind !== address.kind) return stop('path-not-served', 'address-not-key')
  if (parts.coin !== address.coin) return stop('path-not-served', 'network')
  const key = keyAt(account, ECDSA, request.path)
  if (!key.ok) return stop(key.reason, 'key')
  if (!sameBytes(scriptOfKey(parts.kind, key.publicKey), address.script)) return stop('path-not-served', 'address-not-key')
  return { ok: true, address: frame.address, message: frame.message, kind: parts.kind, path: request.path, publicKey: key.publicKey, script: address.script }
}

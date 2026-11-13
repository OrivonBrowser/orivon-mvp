// ENS text records that name where a site lives: each value is parsed into the
// same pointer a contenthash would give, or refused. Nothing is repaired: a value
// with a path, a stray space or an unknown form is no record.

import { CID } from 'multiformats/cid'
import { base58btc } from 'multiformats/bases/base58'
import { base36 } from 'multiformats/bases/base36'
import * as Digest from 'multiformats/hashes/digest'
import { dnsName } from '../resolution/dns-name.js'
import { isAbsoluteUrlOf, parseArweaveId, parseEthUrl, parseMagnet } from '../resolution/pointer-text.js'
import { parseWeb3Target } from '../resolution/web3-target.js'
import type { ContentPointer } from '../resolution/records.js'
import { ipnsPointer, swarmPointerOfReference } from './contenthash.js'
import type { TextRecordType } from './record-keys.js'

/** The longest text record value read: a longer one is no record, whatever it holds. */
export const MAX_TEXT_RECORD_LENGTH = 2048

const LIBP2P_KEY = 0x72
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/
const HEX_64 = /^[0-9a-fA-F]{64}$/
const HEX_128 = /^[0-9a-fA-F]{128}$/
/** Mirrors the bundle hash pattern of `src/broker/policy/pin.ts`, which this directory may not import. */
const BUNDLE_HASH = /^sha256:[0-9a-f]{64}$/
const VISIBLE_ASCII = /^[\x21-\x7e]+$/

/** What follows `prefix` or `slashed` in `value`, or the whole value when it carries neither; a path, query or fragment gives nothing. */
function rootOf (value: string, prefix: string, slashed?: string): string | undefined {
  const rest = value.startsWith(prefix) ? value.slice(prefix.length) : slashed !== undefined && value.startsWith(slashed) ? value.slice(slashed.length) : value
  return rest === '' || /[/?#\s]/.test(rest) ? undefined : rest
}

function ipfsPointer (value: string): ContentPointer | undefined {
  const root = rootOf(value, 'ipfs://', '/ipfs/')
  if (root === undefined) return undefined
  try {
    const cid = CID.parse(root, root.startsWith('k') ? base36 : undefined)
    return cid.code === LIBP2P_KEY ? undefined : { kind: 'ipfs', cid: cid.toV1().toString() }
  } catch {
    return undefined
  }
}

function legacyKey (name: string): ContentPointer | undefined {
  try {
    return ipnsPointer(CID.createV1(LIBP2P_KEY, Digest.decode(base58btc.baseDecode(name))).bytes)
  } catch {
    return undefined
  }
}

function keyCid (name: string): ContentPointer | undefined {
  try {
    const cid = CID.parse(name, name.startsWith('k') ? base36 : undefined)
    return cid.code === LIBP2P_KEY ? ipnsPointer(cid.bytes) : undefined
  } catch {
    return undefined
  }
}

/** A key in any form IPNS writes it (a base58 multihash, or a CID in base32, base36 or base58), or a DNS name to follow through DNSLink. */
function ipnsTextPointer (value: string): ContentPointer | undefined {
  const name = rootOf(value, 'ipns://', '/ipns/')
  if (name === undefined) return undefined
  if (name.includes('.')) {
    const domain = dnsName(name)
    return domain === undefined ? undefined : { kind: 'dnslink', domain }
  }
  return (BASE58.test(name) ? legacyKey(name) : undefined) ?? keyCid(name)
}

function bzzPointer (value: string): ContentPointer | undefined {
  const reference = rootOf(value, 'bzz://')
  if (reference === undefined) return undefined
  if (HEX_64.test(reference)) return swarmPointerOfReference(reference.toLowerCase())
  // A reference with its decryption key is named, never read by this build.
  return HEX_128.test(reference) ? { kind: 'unsupported', protocol: 'swarm (encrypted)' } : undefined
}

function linkPointer (value: string): ContentPointer | undefined {
  if (!VISIBLE_ASCII.test(value) || !/^https?:\/\//.test(value) || value.includes('\\')) return undefined
  try {
    const url = new URL(value)
    const open = (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '' && url.username === '' && url.password === ''
    return open ? { kind: 'link', url: url.href } : undefined
  } catch {
    return undefined
  }
}

function webPointer (scheme: 'https' | 'http', value: string): ContentPointer | undefined {
  return isAbsoluteUrlOf(value, scheme) ? { kind: 'url', scheme, url: new URL(value).href } : undefined
}

/**
 * The pointer a text record of `type` names, or undefined when the value is not
 * a well-formed one of that type. `ipfs` also takes an IPNS key or DNS name.
 */
export function parseTextRecord (type: TextRecordType, value: string): ContentPointer | undefined {
  if (value === '' || value.length > MAX_TEXT_RECORD_LENGTH) return undefined
  switch (type) {
    case 'ipfs':
      return value.startsWith('ipns://') || value.startsWith('/ipns/') ? ipnsTextPointer(value) : ipfsPointer(value)
    case 'bzz':
      return bzzPointer(value)
    case 'arw': {
      const id = rootOf(value, 'ar://')
      const checked = id === undefined ? undefined : parseArweaveId(id)
      return checked === undefined ? undefined : { kind: 'arweave', id: checked }
    }
    case 'magnet': {
      const magnet = parseMagnet(value)
      return magnet === undefined ? undefined : { kind: 'magnet', ...magnet }
    }
    case 'ethfs': {
      const pointer = parseEthUrl(value)
      return pointer === undefined ? undefined : { kind: 'ethfs', pointer }
    }
    case 'web3': {
      const target = parseWeb3Target(value)
      return target === undefined ? undefined : { kind: 'web3', address: target.address, chain: target.chain }
    }
    case 'https':
    case 'http':
      return webPointer(type, value)
    case 'ddoc':
      return BUNDLE_HASH.test(value) ? { kind: 'ddoc-root', bundleHash: value } : undefined
    case 'link':
      return linkPointer(value)
  }
}

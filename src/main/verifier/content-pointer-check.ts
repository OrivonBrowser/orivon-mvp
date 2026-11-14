// Whether a value is a `ContentPointer` as a resolver hands it over: each kind has the fields and the spelling its loader reads.

import { MAX_POINTER_URL } from '../../protocols/verifier-host/protocol.js'
import { BUNDLE_HASH_PATTERN } from '../../broker/policy/pin.js'
import { DNSLINK_VALUE_TEXT } from '../../protocols/resolution/records.js'
import type { ContentPointer } from '../../protocols/resolution/records.js'
import { isRecord, isShortString } from './host-message-guards.js'

/** A URL a person may be shown or sent to: it parses, and its scheme is http or https. */
function isWebUrl (value: unknown): value is string {
  return isShortString(value, MAX_POINTER_URL) && URL.canParse(value) && ['https:', 'http:'].includes(new URL(value).protocol)
}

export function isContentPointer (value: unknown): value is ContentPointer {
  if (!isRecord(value)) return false
  switch (value.kind) {
    case 'url': return (value['scheme'] === 'https' || value['scheme'] === 'http') && isWebUrl(value['url']) && new URL(value['url']).protocol === `${value['scheme']}:`
    case 'arweave': return typeof value['id'] === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value['id'])
    case 'magnet': return typeof value['infohash'] === 'string' && ((value['version'] === 1 && /^[0-9a-f]{40}$/.test(value['infohash'])) || (value['version'] === 2 && /^[0-9a-f]{64}$/.test(value['infohash'])))
    case 'ethfs': return typeof value['pointer'] === 'string' && /^0x[0-9a-f]{40}$/.test(value['pointer'])
    case 'web3': return typeof value['address'] === 'string' && /^0x[0-9a-f]{40}$/.test(value['address']) && typeof value['chain'] === 'string' && /^[a-z0-9-]{1,32}$/.test(value['chain'])
    case 'ddoc-root': return typeof value['bundleHash'] === 'string' && BUNDLE_HASH_PATTERN.test(value['bundleHash'])
    case 'link': return isWebUrl(value['url'])
    case 'ipfs': return typeof value['cid'] === 'string'
    case 'swarm': return typeof value['cid'] === 'string'
    case 'ipns-key': return typeof value['key'] === 'string'
    case 'dnslink': return typeof value['domain'] === 'string' && (value['target'] === undefined || (typeof value['target'] === 'string' && DNSLINK_VALUE_TEXT.test(value['target'])))
    case 'unsupported': return typeof value['protocol'] === 'string'
    default: return false
  }
}

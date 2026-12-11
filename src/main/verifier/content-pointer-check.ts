// Whether a value is a `ContentPointer` as a resolver hands it over: each kind has the fields and the spelling its loader reads. Content is held to its record type's own data: the type is one that
// names content, and the identity is one of the forms the type's record fixes, so a pointer is never content of another type than it says. A key is the canonical key of a type that has keys, and a DNS name's
// type is one whose records may name a DNS name.

import { MAX_POINTER_URL } from '../../protocols/verifier-host/protocol.js'
import { BUNDLE_HASH_PATTERN } from '../../broker/policy/pin.js'
import { DNSLINK_VALUE_TEXT, IDENTITY_TEXT } from '../../protocols/resolution/records.js'
import type { ContentPointer } from '../../protocols/resolution/records.js'
import { keyOf, readsDnsNames } from '../../standards/record-reading.js'
import { matchIdentifier } from '../../standards/record-type.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { isRecord, isShortString } from './host-message-guards.js'

/** A URL a person may be shown or sent to: it parses, and its scheme is http or https. */
function isWebUrl (value: unknown): value is string {
  return isShortString(value, MAX_POINTER_URL) && URL.canParse(value) && ['https:', 'http:'].includes(new URL(value).protocol)
}

/** The most characters a key is written in: no spelling of a key is longer than an identity. */
const MAX_KEY_TEXT = 128

/** Content named by `identity`, of a record type that names content and whose record fixes that identifier form. */
function isFixedContent (type: unknown, identity: unknown): boolean {
  if (typeof type !== 'string' || typeof identity !== 'string' || !IDENTITY_TEXT.test(identity)) return false
  const definition = recordTypeDefinition(type)
  return definition?.content !== undefined && matchIdentifier(definition, identity)?.fixedByRecord === true
}

/** A key as its type spells it canonically: reading it as a typed key gives the same text. */
function isKeyOf (type: unknown, key: unknown): boolean {
  if (typeof type !== 'string' || typeof key !== 'string' || key.length > MAX_KEY_TEXT) return false
  const read = keyOf(type, key)
  return read?.kind === 'key' && read.key === key
}

export function isContentPointer (value: unknown): value is ContentPointer {
  if (!isRecord(value)) return false
  switch (value.kind) {
    case 'content': return isFixedContent(value['type'], value['identity'])
    case 'key': return isKeyOf(value['type'], value['key'])
    case 'url': return (value['scheme'] === 'https' || value['scheme'] === 'http') && isWebUrl(value['url']) && new URL(value['url']).protocol === `${value['scheme']}:`
    case 'web3': return typeof value['address'] === 'string' && /^0x[0-9a-f]{40}$/.test(value['address']) && typeof value['chain'] === 'string' && /^[a-z0-9-]{1,32}$/.test(value['chain'])
    case 'ddoc-root': return typeof value['bundleHash'] === 'string' && BUNDLE_HASH_PATTERN.test(value['bundleHash'])
    case 'link': return isWebUrl(value['url'])
    case 'dnslink': return typeof value['type'] === 'string' && readsDnsNames(value['type']) && typeof value['domain'] === 'string' && (value['target'] === undefined || (typeof value['target'] === 'string' && DNSLINK_VALUE_TEXT.test(value['target'])))
    case 'unsupported': return typeof value['protocol'] === 'string'
    default: return false
  }
}

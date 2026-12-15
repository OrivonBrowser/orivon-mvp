// Whether a value is a `ContentPointer` as a resolver hands it over: each kind has the fields and the spelling its loader reads. Content is held to its record type's own data: the type is one that
// names content, and the identity is an identity in a fixed form of its type (what a form admits, a key's CID in the `ipfs` content form included, is the type's data, not this check's). A key is the
// canonical key of a type that has keys, and a DNS name's type is one whose records may name a DNS name.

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

const WORD = /^[a-z0-9-]{1,32}$/
const wordOf = (value: unknown): string => typeof value === 'string' && WORD.test(value) ? value : 'unreadable'
/** How deep in a reply, and how many values of it, `refusedPointerOf` looks: a reply's pointers sit a few levels down. */
const MAX_DEPTH = 6
const MAX_VISITED = 2000

/** The kind and record type of the first pointer in `reply` that `isContentPointer` refuses, for the line a refused reply leaves in the log (never a value of it); undefined when none is. */
export function refusedPointerOf (reply: unknown): string | undefined {
  let visited = 0
  const look = (value: unknown, depth: number): string | undefined => {
    if (depth > MAX_DEPTH || visited >= MAX_VISITED || typeof value !== 'object' || value === null) return undefined
    visited += 1
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) {
        const found = look(item, depth + 1)
        if (found !== undefined) return found
      }
      return undefined
    }
    const fields = value as Record<string, unknown>
    const pointer = fields['pointer']
    if (isRecord(pointer) && !isContentPointer(pointer)) return `kind ${wordOf(pointer['kind'])}, record type ${wordOf(pointer['type'])}`
    for (const field of Object.values(fields)) {
      const found = look(field, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  return look(reply, 0)
}

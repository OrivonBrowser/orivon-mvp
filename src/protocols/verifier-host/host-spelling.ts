// How the verifier host and main read a host as the name a chain is asked about. Pure: an address or a single label is the built-in engine's, a spelling no name has is
// refused, a `:port` is dropped as the name router drops it, and any other host is a name of the namespace its last label makes.

import { canonicalAddress } from '../../broker/policy/address.js'
import type { Namespace } from '../resolution/providers.js'

/** An underscore is in hosts the engine opens, so it spells a name here too. */
const HOST_NAME = /^[a-z0-9._-]{1,253}$/
const OTHER_STOPS = /[。．｡]/g
const NUMERIC_LAST_LABEL = /^(?:\d+|0x[0-9a-f]*)$/
const PORT = /^\d{1,5}$/
const BRACKETED = /^\[([0-9a-f:.]+)\](?::\d{1,5})?$/

/** Whether `text` is an IPv6 literal exactly as written: `canonicalAddress` reads it, and reads it without trimming, unbracketing or dropping a zone. */
const isIpv6 = (text: string): boolean => text.includes(':') && text === text.trim() && canonicalAddress(text) !== null

/** A host as a chain reads it. */
export type Spelled =
  | { readonly kind: 'engine' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'name', readonly name: string, readonly namespace: Namespace }

const ENGINE: Spelled = { kind: 'engine' }
const INVALID: Spelled = { kind: 'invalid' }

/**
 * The host as the chain reads it. An IPv6 literal, with brackets or without, is the engine's; a single colon is a port and is dropped, so a CONNECT authority
 * is read as the host it names; any other colon makes a spelling no name has.
 */
export function spellHost (host: string): Spelled {
  let text = host.toLowerCase().replace(OTHER_STOPS, '.')
  if (text.startsWith('[')) return isIpv6(BRACKETED.exec(text)?.[1] ?? '') ? ENGINE : INVALID
  const colons = text.split(':').length - 1
  if (colons >= 2) return isIpv6(text) ? ENGINE : INVALID
  if (colons === 1) {
    const [bare = '', port = ''] = text.split(':')
    if (!PORT.test(port)) return INVALID
    text = bare
  }
  if (!HOST_NAME.test(text)) return INVALID
  const labels = text.split('.')
  if (labels.length === 1) return ENGINE
  if (labels.includes('')) return INVALID
  const last = labels[labels.length - 1] ?? ''
  return NUMERIC_LAST_LABEL.test(last) ? ENGINE : { kind: 'name', name: text, namespace: `.${last}` }
}

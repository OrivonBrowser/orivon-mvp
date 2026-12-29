// Whether an Account's descriptor can serve a Crypto, and whether an Address list may be used with them. A refusal
// names its reason, so a page can say why an Account or a list is not offered.

import type { AccountDescriptor } from '../contracts/index.js'
import type { AddressListInfo } from './address-list.js'
import type { CryptoRequires } from './crypto.js'
import { descriptorProblem } from './descriptor.js'
import type { KindOf } from './descriptor.js'
import { keyListCovers, keyListsOverlap, parseTemplate } from './key-list.js'
import type { PathTemplate } from './key-list.js'

export type ServeRefusal =
  | 'no-descriptor'
  | 'invalid-descriptor'
  | 'scheme'
  | 'capability'
  | 'chain-missing'
  | 'chain-differs'
  | 'network-missing'
  | 'network-differs'
  | 'no-key-path'

/**
 * Null when `descriptor` can serve a Crypto that asks for `requires`, else why not. A field the Crypto names (chain,
 * network) that the descriptor leaves out is a refusal of its own: absent is not a match. An Account with no key path,
 * such as the password vault, overlaps nothing, so no coin's Crypto is ever served by it.
 */
export function descriptorServes (descriptor: AccountDescriptor, requires: CryptoRequires, kindOf: KindOf): ServeRefusal | null {
  if (descriptorProblem(descriptor, kindOf) !== null) return 'invalid-descriptor'
  if (descriptor.algorithm.scheme !== requires.scheme) return 'scheme'
  if (!requires.capabilities.every((capability) => descriptor.algorithm.capabilities.includes(capability))) return 'capability'
  const { chain, network } = descriptor.context
  if (requires.chain !== undefined && chain !== requires.chain) return chain === undefined ? 'chain-missing' : 'chain-differs'
  if (requires.network !== undefined && network !== requires.network) return network === undefined ? 'network-missing' : 'network-differs'
  return keyListsOverlap(descriptor.key.keyList, requires.keyList) ? null : 'no-key-path'
}

export type ListRefusal = 'view-only' | 'bad-template' | 'no-crypto' | 'outside-crypto' | 'account-cannot-derive'

export type ListFit = { readonly ok: true, readonly template: PathTemplate } | { readonly ok: false, readonly reason: ListRefusal }

/**
 * Whether a list may give a site an address. Only a derivation list can. Its template, with `{i}` read as `{0-*}`,
 * must sit inside the active Crypto's key list, which keeps another coin's subtree out of this coin's addresses, and
 * inside the Account's key list when an Account is named.
 */
export function listFits (list: AddressListInfo, requires: CryptoRequires | undefined, account?: AccountDescriptor): ListFit {
  if (list.kind !== 'derivation') return { ok: false, reason: 'view-only' }
  const template = parseTemplate(list.pathTemplate)
  if (template === null) return { ok: false, reason: 'bad-template' }
  if (requires === undefined) return { ok: false, reason: 'no-crypto' }
  if (!keyListCovers(requires.keyList, template.pattern)) return { ok: false, reason: 'outside-crypto' }
  if (account !== undefined && !keyListCovers(account.key.keyList, template.pattern)) return { ok: false, reason: 'account-cannot-derive' }
  return { ok: true, template }
}

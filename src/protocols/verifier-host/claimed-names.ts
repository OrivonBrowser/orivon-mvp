// The namespaces the host's installed name resolvers claim, kept in the address table the host's own fences read: a URL that
// names a host under one is never fetched, whether or not Chromium was told to send it here, since a lookup of it would tell a
// resolver on the internet the name. Main claims the same set for its own checks; the host is told of the resolvers, so it claims
// from them.

import { isEngineFirstNamespace, isReservedNamespace } from '../../integrations/reserved.js'
import type { ProtocolAddresses } from '../address.js'
import { BUILTIN_ADDRESSES } from '../builtin.js'
import { installedNamesDescriptor } from '../installed-names.js'
import { isEngineEntry } from './protocol.js'
import type { NameChainEntry } from './protocol.js'

/**
 * Replaces the claimed set with the namespaces of the rows of `entries` that are name resolvers and on: an engine row, or a resolver that is off, stopped or
 * revoked, claims nothing. The list is a person's files' to write, so a namespace that is reserved, one the internet's DNS answers (`.com`) and `*` are left
 * out on their own, as is anything a protocol already serves (`.eth`): a claim of one would fence every fetch of a public site.
 */
export function claimNamespacesOf (entries: readonly NameChainEntry[], addresses: Pick<ProtocolAddresses, 'claimNamespaces'> = BUILTIN_ADDRESSES): void {
  const on = entries.filter((entry) => !isEngineEntry(entry) && (entry.state ?? 'on') === 'on')
  addresses.claimNamespaces(installedNamesDescriptor(on.map((entry) => entry.namespace).filter((namespace) => !isReservedNamespace(namespace) && !isEngineFirstNamespace(namespace))))
}

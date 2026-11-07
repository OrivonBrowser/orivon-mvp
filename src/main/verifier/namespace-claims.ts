// The namespaces installed name resolvers claim, kept in the address table while the browser runs. Chromium maps names
// once, at launch (`launch-rules.ts`); the claim is what the rest of the browser may know of a namespace a resolver
// brought since. Today it makes the certificate check accept nothing but this run's certificate for such a name, apart from
// a verdict Chromium cached before the claim.

import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'
import { claimedNamespacesOf } from '../integrations/registry-store.js'
import type { RevocationOf } from '../integrations/registry-store.js'
import { closePooledConnections } from './session-hooks.js'

/** What the claim reads of the registry of integrations. */
export interface ClaimSource {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  readonly onChange: (listener: () => void) => () => void
}

/**
 * Claims, now and at every change of the registry, the namespaces of the rows `routableResolverRow` passes: the same check
 * the launch maps by, so a namespace that would be mapped at the next start is claimed in this run. Says once in the log
 * which of them are claimed but not mapped, and so wait for a restart. A change that adds one to those calls `gained` with
 * the new ones, after the claim is in force; the first claim, made when nothing has been loaded, never does. Returns how to
 * stop following.
 */
export function followNamespaceClaims (source: ClaimSource, addresses: Pick<ProtocolAddresses, 'claimNamespaces' | 'pendingNamespaces'>, log: (message: string) => void, gained: (namespaces: readonly string[]) => void = () => {}): () => void {
  let told = ''
  let pending: readonly string[] = []
  const claim = (changed: boolean): void => {
    addresses.claimNamespaces(installedNamesDescriptor(claimedNamespacesOf(source.entries(), source.revocationOf)))
    const now = addresses.pendingNamespaces()
    const added = now.filter((namespace) => !pending.includes(namespace))
    pending = now
    const waiting = now.join(', ')
    if (waiting !== told) {
      told = waiting
      if (waiting !== '') log(`[integrations] namespaces claimed that open after a restart: ${waiting}`)
    }
    if (changed && added.length > 0) gained(added)
  }
  claim(false)
  return source.onChange(() => { claim(true) })
}

/**
 * The registry of integrations exists: the namespaces its name resolvers claim are the browser's address table's claimed set
 * now, and again at every change. A claimed namespace that was not mapped at launch opens after the next start; until then
 * the certificate check accepts nothing but this run's certificate for a name under it, and a claim that adds one ends the
 * open connections of every session that check is on, so a socket made before it cannot carry a name it now guards. The
 * verdict Chromium cached for a host before the claim stays until a guard that cancels a request to such a name before it
 * connects is built.
 */
export function claimNamespacesFrom (source: ClaimSource): void {
  followNamespaceClaims(source, BUILTIN_ADDRESSES, (message) => { console.warn(message) }, () => { void closePooledConnections().catch((error: unknown) => { console.error('[verifier] the open connections could not be ended after a claim:', error) }) })
}

// The namespaces installed name resolvers claim, kept in the address table while the browser runs. Chromium maps names
// once, at launch (`launch-rules.ts`); the claim is what the rest of the browser may know of a namespace a resolver
// brought since. It makes the certificate check accept nothing but this run's certificate for such a name, and the guard on
// every session (`../route/pending-namespace-guard.ts`) cancel a request to it.

import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { installedNamesDescriptor } from '../../protocols/installed-names.js'
import { claimedNamespacesOf } from '../integrations/registry-store.js'
import type { RevocationOf } from '../integrations/registry-store.js'

/** What the claim reads of the registry of integrations. */
export interface ClaimSource {
  readonly entries: () => readonly IntegrationEntry[]
  readonly revocationOf: RevocationOf
  /**
   * What a row's host was started to reach, as one word that is `none` while it reaches nothing (`egressReachKey`). A scheme's claim names it, so a host that
   * moves its reach is a new claim and the verifier mounts the scheme's names anew. Absent: no row reaches anything.
   */
  readonly reachOf?: (entry: IntegrationEntry) => string
  readonly onChange: (listener: () => void) => () => void
  /** What each installed integration was accepted as, which says what code a row runs: a claim for a row follows it. Absent: no row names code, so a claim is for its row alone. */
  readonly grants?: {
    readonly get: (principal: Principal) => IntegrationGrant | undefined
    readonly onChange: (listener: (principal: Principal) => void) => () => void
  }
}

/**
 * Claims, now and at every change of the registry, the namespaces of the rows `routableResolverRow` passes: the same check
 * the launch maps by, so a namespace that would be mapped at the next start is claimed in this run. Says once in the log
 * which of them are claimed but not mapped, and so wait for a restart. Returns how to stop following.
 */
export function followNamespaceClaims (source: ClaimSource, addresses: Pick<ProtocolAddresses, 'claimNamespaces' | 'pendingNamespaces'>, log: (message: string) => void): () => void {
  let told = ''
  const claim = (): void => {
    addresses.claimNamespaces(installedNamesDescriptor(claimedNamespacesOf(source.entries(), source.revocationOf)))
    const waiting = addresses.pendingNamespaces().join(', ')
    if (waiting !== told) {
      told = waiting
      if (waiting !== '') log(`[integrations] namespaces claimed that open after a restart: ${waiting}`)
    }
  }
  claim()
  return source.onChange(claim)
}

/**
 * The registry of integrations exists: the namespaces its name resolvers claim are the browser's address table's claimed set
 * now, and again at every change. A claimed namespace that was not mapped at launch opens after the next start; until then
 * the certificate check accepts nothing but this run's certificate for a name under it, and the guard on every session
 * cancels a request to it before the cache, the pool and that check are consulted. A connection already open when a claim is
 * made is not ended.
 */
export function claimNamespacesFrom (source: ClaimSource): void {
  followNamespaceClaims(source, BUILTIN_ADDRESSES, (message) => { console.warn(message) })
}

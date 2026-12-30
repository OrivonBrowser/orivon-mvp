// A plain, Electron-free "something about this origin's grants changed"
// signal -- src/broker/ must never import Electron (README.md), so the push
// to a live Settings page has to start as a listener set here, not an event
// emitter borrowed from Node or Electron. Two sources emit on it: the
// functions of `../index.ts` that mutate the ledger or the picked-path
// ledger (grant/revoke/revokePersisted/revokeUserSelectedPath), the one door
// every surface already grants and revokes through (this file's own header on
// why that door exists), and the code-grant ledger, through
// `forwardCodeGrantChanges` below.

import type { CodeGrantLedger } from './code-grant-ledger.js'
import { parsePrincipal } from '../policy/principal.js'

/** What changed: a capability grant or pick, or a standard-code grant. */
export type GrantsChangeScope = 'capability' | 'code'

export type GrantsChangeListener = (origin: string, scope?: GrantsChangeScope) => void

/**
 * What a listener of a grants change is, in fixed words: the line logged when one throws names this and nothing of what changed, so the line says which watch failed and never which site.
 * `other` is a listener that names none (a test's).
 */
export type GrantsListenerKind =
  | 'claims' | 'series' | 'wallet' | 'hid-approvals' | 'hid-revocation' | 'integration-hosts' | 'scheme-routing' | 'internal-pages' | 'router' | 'marks' | 'route-forget' | 'given-sites' | 'other'

export interface GrantsChangeEmitter {
  /** Returns the unsubscribe. `kind` says what the listener is, for the line logged when it throws. */
  onChange: (listener: GrantsChangeListener, kind?: GrantsListenerKind) => () => void
  emit: (origin: string, scope?: GrantsChangeScope) => void
}

export function createGrantsChangeEmitter (): GrantsChangeEmitter {
  const listeners = new Set<{ readonly listener: GrantsChangeListener, readonly kind: GrantsListenerKind }>()
  return {
    onChange (listener, kind = 'other') {
      const entry = { listener, kind }
      listeners.add(entry)
      return () => { listeners.delete(entry) }
    },
    emit (origin, scope = 'capability') {
      // A listener keyed on origins never meets a principal string: a change to an integration's grants reads as a change of the site that offers it.
      const parsed = parsePrincipal(origin)
      const told = parsed?.kind === 'integration' ? parsed.origin : origin
      // Each listener in a try of its own: the change has already taken effect in the ledger, so a listener that throws (a tab whose renderer the shell ended on purpose, say) is
      // neither told to the caller of `broker.grant` as that grant failing, nor a reason for the listeners after it to miss the change. The line names the listener's kind (a fixed word)
      // and no origin, principal or error text: a private session's log must not carry the one that changed.
      for (const { listener, kind } of [...listeners]) {
        try {
          listener(told, scope)
        } catch {
          console.error(`[broker] a listener of a grants change threw (${kind}); the change was still told to the others`)
        }
      }
    }
  }
}

/**
 * Tells listeners of a code-grant change by the origin that holds or offers it: a listener keyed on
 * origins never meets a principal string, and a change to an integration's grants reads as a change
 * of the site that offers it. An extension has no site to tell.
 */
export function forwardCodeGrantChanges (codeGrants: Pick<CodeGrantLedger, 'onChange'>, emitter: Pick<GrantsChangeEmitter, 'emit'>): () => void {
  return codeGrants.onChange((principal) => {
    const parsed = parsePrincipal(principal)
    if (parsed?.kind === 'site' || parsed?.kind === 'integration') emitter.emit(parsed.origin, 'code')
  })
}

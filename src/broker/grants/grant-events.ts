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

export interface GrantsChangeEmitter {
  /** Returns the unsubscribe. */
  onChange: (listener: GrantsChangeListener) => () => void
  emit: (origin: string, scope?: GrantsChangeScope) => void
}

export function createGrantsChangeEmitter (): GrantsChangeEmitter {
  const listeners = new Set<GrantsChangeListener>()
  return {
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    emit (origin, scope = 'capability') {
      // A listener keyed on origins never meets a principal string: a change to an integration's grants reads as a change of the site that offers it.
      const parsed = parsePrincipal(origin)
      const told = parsed?.kind === 'integration' ? parsed.origin : origin
      for (const listener of listeners) listener(told, scope)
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

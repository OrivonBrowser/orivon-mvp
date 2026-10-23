// A plain, Electron-free "something about this origin's grants changed"
// signal -- src/broker/ must never import Electron (README.md), so the push
// to a live Settings page has to start as a listener set here, not an event
// emitter borrowed from Node or Electron. `../../index.ts` is the only
// caller that emits: the four functions that actually mutate the ledger or
// the picked-path ledger (grant/revoke/revokePersisted/
// revokeUserSelectedPath) are the one door every surface already grants and
// revokes through (this file's own header on why that door exists), so
// hooking those four is the whole mechanism -- no other file needs to know
// this exists.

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
      for (const listener of listeners) listener(origin, scope)
    }
  }
}

/**
 * Tells listeners of a code-grant change by the origin that holds or offers it: a listener keyed on
 * origins never meets a principal string, and a change to an integration's grants reads as a change
 * of the site that offers it.
 */
export function forwardCodeGrantChanges (codeGrants: Pick<CodeGrantLedger, 'onChange'>, emitter: Pick<GrantsChangeEmitter, 'emit'>): () => void {
  return codeGrants.onChange((principal) => {
    const parsed = parsePrincipal(principal)
    if (parsed !== null && parsed.kind !== 'internal') emitter.emit(parsed.origin, 'code')
  })
}

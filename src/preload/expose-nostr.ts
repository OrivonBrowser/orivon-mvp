// Installs `window.nostr` (NIP-07) into an ordinary tab's main world (./surface/nostr.ts), with the one closure it reaches the main
// process through. Called from ./ordinary-tab.ts, so it runs in a tab's top frame only and never in an extension's own page. Same order
// rule as ./expose-ethereum.ts: AFTER `exposeOrivon()` and BEFORE `exposeFetchRoute()`, because the installer reads its page-caller
// check from the internal-net slot the first creates and the second releases.

import { contextBridge } from 'electron'
import { call, TIMEOUT_MS } from './surface/control-call.js'
import { installNostr } from './surface/nostr.js'
import type { NostrBridge, NostrReply } from './surface/nostr.js'

/** The words of a failure of the transport itself (a refused frame, a request budget that ran out); the main process words its own answers. */
function transportFailure (error: unknown): NostrReply {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'denied') return { ok: false, code: 'denied', message: 'The request could not be attributed to this page.' }
  if (code === 'limit') return { ok: false, code: 'limit', message: 'Too many requests.' }
  return { ok: false, code: 'internal', message: 'Internal error' }
}

/** One request of the page: resolves the main process's reply, and never rejects, because an error thrown over the bridge loses its code. */
export async function nostrRequestBridge (method: string, params: unknown): Promise<NostrReply> {
  try {
    return await call<NostrReply>('compat.nostr', params === undefined ? { method } : { method, params }, TIMEOUT_MS.compat)
  } catch (error) {
    return transportFailure(error)
  }
}

export const nostrBridge: NostrBridge = { request: nostrRequestBridge }

/**
 * Fail-open like `exposeEthereum()`: `executeInMainWorld` is experimental, and a page without `window.nostr` is degraded, not
 * broken, so a failure is logged and the rest of the preload goes on.
 */
export function exposeNostr (): void {
  if (typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    contextBridge.executeInMainWorld({ func: installNostr, args: [nostrBridge] })
  } catch (error) {
    console.error('[orivon] window.nostr was not installed', error)
  }
}

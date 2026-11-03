// Installs `window.ethereum` and the EIP-6963 announce into an ordinary tab's main world (./surface/ethereum.ts), with the one
// closure it reaches the main process through. Called from ./ordinary-tab.ts, so it runs in a tab's top frame only and never in
// an extension's own page. It must run AFTER `exposeOrivon()` and BEFORE `exposeFetchRoute()`: the installer reads its page-caller
// check from the internal-net slot the first creates and the second releases.

import { contextBridge } from 'electron'
import { call, TIMEOUT_MS } from './surface/control-call.js'
import { installEthereum } from './surface/ethereum.js'
import type { EthereumBridge, EthereumReply } from './surface/ethereum.js'

/** The words of a failure of the transport itself (a refused frame, a request budget that ran out); the main process words its own answers. */
function transportFailure (error: unknown): EthereumReply {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'denied') return { ok: false, code: 4100, message: 'The requested method has not been authorized.' }
  if (code === 'limit') return { ok: false, code: -32005, message: 'Too many requests.' }
  return { ok: false, code: -32603, message: 'Internal error' }
}

/** One request of the page: resolves the main process's reply, and never rejects, because an error thrown over the bridge loses its code. */
export async function ethereumRequestBridge (method: string, params: unknown): Promise<EthereumReply> {
  try {
    return await call<EthereumReply>('compat.ethereum', params === undefined ? { method } : { method, params }, TIMEOUT_MS.compat)
  } catch (error) {
    return transportFailure(error)
  }
}

export const ethereumBridge: EthereumBridge = { request: ethereumRequestBridge }

/**
 * Fail-open like `exposeFetchRoute()`: `executeInMainWorld` is experimental, and a page without `window.ethereum` is
 * degraded, not broken, so a failure is logged and the rest of the preload goes on.
 */
export function exposeEthereum (): void {
  if (typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    contextBridge.executeInMainWorld({ func: installEthereum, args: [ethereumBridge] })
  } catch (error) {
    console.error('[orivon] window.ethereum was not installed', error)
  }
}

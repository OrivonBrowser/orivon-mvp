// Installs the Bitcoin provider a sats-connect dApp discovers (./surface/bitcoin-provider.ts) into an ordinary tab's main world, with
// the one closure it reaches the main process through. Called from ./ordinary-tab.ts, so it runs in a tab's top frame only and never in
// an extension's own page. It must run AFTER `exposeOrivon()` and BEFORE `exposeFetchRoute()`: the installer reads its page-caller
// check from the internal-net slot the first creates and the second releases.

import { contextBridge } from 'electron'
import { call, TIMEOUT_MS } from './surface/control-call.js'
import { installBitcoinProvider } from './surface/bitcoin-provider.js'
import type { BitcoinBridge, BitcoinReply } from './surface/bitcoin-provider.js'

/** The words of a failure of the transport itself (a refused frame, a request budget that ran out); the main process words its own answers. */
function transportFailure (error: unknown): BitcoinReply {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'denied') return { ok: false, code: -32002, message: 'The site is not allowed to use this wallet.' }
  if (code === 'limit') return { ok: false, code: -32603, message: 'Too many requests.' }
  return { ok: false, code: -32603, message: 'Internal error' }
}

/** One request of the page: resolves the main process's reply, and never rejects, because an error thrown over the bridge loses its code. */
export async function bitcoinRequestBridge (method: string, params: unknown): Promise<BitcoinReply> {
  try {
    return await call<BitcoinReply>('compat.bitcoin', params === undefined ? { method } : { method, params }, TIMEOUT_MS.compatBitcoin)
  } catch (error) {
    return transportFailure(error)
  }
}

export const bitcoinBridge: BitcoinBridge = { request: bitcoinRequestBridge }

/**
 * Fail-open like `exposeFetchRoute()`: `executeInMainWorld` is experimental, and a page without the provider is
 * degraded, not broken, so a failure is logged and the rest of the preload goes on.
 */
export function exposeBitcoinProvider (): void {
  if (typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    contextBridge.executeInMainWorld({ func: installBitcoinProvider, args: [bitcoinBridge] })
  } catch (error) {
    console.error('[orivon] the Bitcoin provider was not installed', error)
  }
}

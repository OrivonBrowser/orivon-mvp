// Installs `window.ethereum` and the EIP-6963 announce into an ordinary tab's main world (./surface/ethereum.ts), with the one
// closure it reaches the main process through. Called from ./ordinary-tab.ts, so it runs in a tab's top frame only and never in
// an extension's own page. It must run AFTER `exposeOrivon()` and BEFORE `exposeFetchRoute()`: the installer reads its page-caller
// check from the internal-net slot the first creates and the second releases.

import { contextBridge } from 'electron'
import { call, TIMEOUT_MS } from './surface/control-call.js'
import { installEthereum } from './surface/ethereum.js'
import type { EthereumBridge, EthereumPoll, EthereumReply } from './surface/ethereum.js'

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

/**
 * One wait for the page's events. It sends no abandon message (a cancel would be a second request, and main ends the wait itself
 * at 25 s, on a navigation, or when the same frame asks again), and it answers what to do next as data: ask again, ask after a
 * pause (the origin is calling too often), or stop (the transport refused it).
 */
export async function ethereumEventsBridge (): Promise<EthereumPoll> {
  try {
    const events = await call<ReadonlyArray<{ readonly name: string, readonly value: unknown }> | null>('compat.awaitEvent', undefined, TIMEOUT_MS.compatEvents)
    return events === null || events.length === 0 ? { kind: 'idle' } : { kind: 'events', events }
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (code === 'timeout') return { kind: 'idle' }
    if (code === 'limit') return { kind: 'wait' }
    return { kind: 'stop' }
  }
}

export const ethereumBridge: EthereumBridge = { request: ethereumRequestBridge, awaitEvents: ethereumEventsBridge }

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

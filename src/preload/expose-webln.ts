// Installs `window.webln` into an ordinary tab's main world (./surface/webln.ts), with the one closure it reaches the main process through.
// Called from ./ordinary-tab.ts, so it runs in a tab's top frame only and never in an extension's own page. It must run AFTER `exposeOrivon()`
// and BEFORE `exposeFetchRoute()`: the installer reads its page-caller check from the internal-net slot the first creates and the second
// releases.
//
// A payment can outlast any one call (a swap waits for a block), so the closure starts it with one `compat.webln` call that answers with the
// payment's id, then follows it with long polls the way `orivon.pay` does (./surface/pay.ts). The click is read HERE, in the isolated world,
// where the page cannot rewrite `userActivation`; the authority is main's own record of the input it saw on the tab.

import { contextBridge } from 'electron'
import type { CompatReply } from '../broker/transport/compat-validation.js'
import { call, TIMEOUT_MS } from './surface/control-call.js'
import { installWebln } from './surface/webln.js'
import type { WeblnBridge, WeblnReply } from './surface/webln.js'

/** After a refusal for calling too often, the wait before the poll asks again. */
const RETRY_AFTER_LIMIT_MS = 1_000
const NO_CLICK_WORDS = 'A payment needs a click or key press in the page.'
/** The words of a payment the person turned away and of one that did not complete: the transport's own, the same as main's. */
const DENIED_WORDS = 'The payment was not made.'
const UNREACHABLE_WORDS = 'The payment did not complete.'
const NOT_SUPPORTED_WORDS = 'not supported'

const failure = (message: string): WeblnReply => ({ ok: false, message })

function transportFailure (error: unknown): WeblnReply {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'unavailable') return failure(NOT_SUPPORTED_WORDS)
  return failure(code === 'denied' ? DENIED_WORDS : UNREACHABLE_WORDS)
}

const wordsOf = (reply: Extract<CompatReply, { ok: false }>): WeblnReply => failure(typeof reply.message === 'string' ? reply.message : UNREACHABLE_WORDS)

/** One status poll, asking again after a local timeout or a refusal for calling too often. */
async function poll (id: string, since: string | undefined): Promise<CompatReply> {
  for (;;) {
    try {
      return await call<CompatReply>('compat.webln', { method: 'status', params: since === undefined ? { id } : { id, since } }, TIMEOUT_MS.payStatus)
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === 'timeout') continue
      if (code === 'limit') {
        await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_LIMIT_MS))
        continue
      }
      throw error
    }
  }
}

/** One payment of the page: resolves the preimage or the words of why it was not made, and never rejects, because an error thrown over the bridge loses its words. */
export async function weblnSendPayment (invoice: string): Promise<WeblnReply> {
  if (navigator.userActivation?.isActive !== true) return failure(NO_CLICK_WORDS)
  try {
    const started = await call<CompatReply>('compat.webln', { method: 'sendPayment', params: { invoice } }, TIMEOUT_MS.payAsk)
    if (!started.ok) return wordsOf(started)
    const id = (started.result as { id?: unknown } | null)?.id
    if (typeof id !== 'string') return failure(UNREACHABLE_WORDS)
    let since: string | undefined
    for (;;) {
      const reply = await poll(id, since)
      if (!reply.ok) return wordsOf(reply)
      const { preimage, status } = (reply.result ?? {}) as { preimage?: unknown, status?: unknown }
      if (typeof preimage === 'string') return { ok: true, result: { preimage } }
      if (status !== 'asking' && status !== 'paying') return failure(UNREACHABLE_WORDS)
      since = status
    }
  } catch (error) {
    return transportFailure(error)
  }
}

export const weblnBridge: WeblnBridge = { sendPayment: weblnSendPayment }

/** Fail-open like `exposeEthereum()`: a page without `window.webln` is degraded, not broken, so a failure is logged and the rest of the preload goes on. */
export function exposeWebln (): void {
  if (typeof contextBridge.executeInMainWorld !== 'function') return
  try {
    contextBridge.executeInMainWorld({ func: installWebln, args: [weblnBridge] })
  } catch (error) {
    console.error('[orivon] window.webln was not installed', error)
  }
}

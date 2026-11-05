// `window.webln`: a compatibility shim over the payment sheet, installed into an ordinary tab's main world. It has one working method,
// `sendPayment`, which asks main to pay the invoice as a payment the person confirms on the payment sheet; `enable` resolves with no question
// (the site's right to ask is asked at the first `sendPayment`), and every other method of the standard rejects `not supported`.
//
// SERIALISED, like `installEthereum`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the
// page's world, so every helper is declared inside the body and nothing is read from this module's scope. It is its own installer, outside
// `installOrivon`'s `guarded`, so it reads the page-caller check itself, once, at install time.

/** What the isolated world answers to a payment: the preimage, or the words of why the payment was not made. */
export type WeblnReply =
  | { readonly ok: true, readonly result: { readonly preimage: string } }
  | { readonly ok: false, readonly message: string }

/** The one closure the isolated world hands over. It never rejects: an error crosses `contextBridge` as data. */
export interface WeblnBridge {
  readonly sendPayment: (invoice: string) => Promise<WeblnReply>
}

/**
 * Runs IN THE MAIN WORLD. `target` defaults to the real `window`; a test passes a stand-in so the one shared global environment is never
 * touched. The page-caller check is read from the internal-net slot `installOrivon` leaves, once, and kept in this closure; no slot, or no
 * check in it, refuses `sendPayment`. This must run after `exposeOrivon()` and before `exposeFetchRoute()`, which releases the slot.
 */
export function installWebln (bridge: WeblnBridge, target: object = typeof window === 'undefined' ? {} : window): void {
  const host = target as { [key: symbol]: unknown }
  const slot = host[Symbol.for('orivon.internal-net')] as { callerIsPage?: (exclude: (...args: never[]) => unknown) => boolean } | undefined
  const callerIsPage = typeof slot?.callerIsPage === 'function' ? slot.callerIsPage : undefined
  const send = bridge.sendPayment
  const MAX_INVOICE = 4096

  function rejected (message: string): Promise<never> {
    return Promise.reject(new Error(message))
  }
  function allowed (entry: (...args: never[]) => unknown): boolean {
    try { return callerIsPage !== undefined && callerIsPage(entry) } catch { return false }
  }

  function sendPayment (paymentRequest: unknown): Promise<{ preimage: string }> {
    if (!allowed(sendPayment)) return rejected("The caller could not be attributed to this page's own script.")
    if (typeof paymentRequest !== 'string' || paymentRequest.length === 0 || paymentRequest.length > MAX_INVOICE) return rejected('sendPayment needs a BOLT 11 payment request.')
    let pending: Promise<WeblnReply>
    try {
      pending = send(paymentRequest)
    } catch {
      return rejected('The payment request could not be sent.')
    }
    return pending.then(
      (reply) => {
        if (typeof reply === 'object' && reply !== null && reply.ok === true && typeof reply.result?.preimage === 'string') return { preimage: reply.result.preimage }
        return rejected(typeof reply === 'object' && reply !== null && reply.ok === false && typeof reply.message === 'string' ? reply.message : 'The payment did not complete.')
      },
      () => rejected('The payment did not complete.')
    )
  }
  function enable (): Promise<void> {
    return Promise.resolve()
  }
  function notSupported (): Promise<never> {
    return rejected('not supported')
  }

  const webln: Record<string, unknown> = {}
  const open = (value: unknown): PropertyDescriptor => ({ value, writable: true, configurable: true, enumerable: true })
  Object.defineProperties(webln, {
    enable: open(enable),
    sendPayment: open(sendPayment),
    getInfo: open(notSupported),
    keysend: open(notSupported),
    makeInvoice: open(notSupported),
    signMessage: open(notSupported),
    verifyMessage: open(notSupported),
    lnurl: open(notSupported)
  })

  // Writable and configurable: another wallet's script may take the name, as it can in any browser.
  Object.defineProperty(target, 'webln', { value: webln, writable: true, configurable: true, enumerable: true })
}

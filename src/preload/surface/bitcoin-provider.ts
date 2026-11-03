// `window.OrivonProviders.BitcoinProvider` and its entry in `window.btc_providers` (WBIP-004): the Bitcoin provider a sats-connect dApp
// finds, installed into an ordinary tab's main world. Everything it answers is asked of main over one control method,
// `compat.bitcoin`, which maps the call onto the origin's own code calls; nothing here knows an address, a key or a chain.
//
// SERIALISED, like `installOrivon`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the
// page's world, so every helper is declared inside the body and nothing is read from this module's scope. It is its own installer, outside
// `installOrivon`'s `guarded`, so it reads the page-caller check itself, once, at install time.

/** What the main process answers to one request: the value, or the code and words of the error the page is thrown. */
export type BitcoinReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: number, readonly message: string }

/** The one closure the isolated world hands over. It never rejects: an error crosses `contextBridge` as data, because a thrown object arrives with its `code` dropped. */
export interface BitcoinBridge {
  readonly request: (method: string, params: unknown) => Promise<BitcoinReply>
}

/**
 * Runs IN THE MAIN WORLD. `target` defaults to the real `window`; a test passes a stand-in so the one shared global
 * environment is never touched.
 *
 * The page-caller check is read from the internal-net slot `installOrivon` leaves, once, and kept in this closure: a read per
 * call would let any script plant `{ callerIsPage: () => true }` under that registered symbol later. No slot, or no check
 * in it, refuses every request. This must run after `exposeOrivon()` and before `exposeFetchRoute()`, which releases the slot.
 *
 * `window.btc_providers` is appended to when a wallet extension's script made it first, and made when nobody did: never replaced.
 */
export function installBitcoinProvider (
  bridge: BitcoinBridge,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  const host = target as { [key: symbol]: unknown, [key: string]: unknown }
  const slot = host[Symbol.for('orivon.internal-net')] as { callerIsPage?: (exclude: (...args: never[]) => unknown) => boolean } | undefined
  const callerIsPage = typeof slot?.callerIsPage === 'function' ? slot.callerIsPage : undefined
  const send = bridge.request
  const ID = 'OrivonProviders.BitcoinProvider'
  let counter = 0

  function allowed (entry: (...args: never[]) => unknown): boolean {
    try { return callerIsPage !== undefined && callerIsPage(entry) } catch { return false }
  }
  function failure (id: string, code: number, message: string): Promise<unknown> {
    return Promise.resolve({ jsonrpc: '2.0', id, error: { code, message } })
  }

  // The library calls `request(method, params)` and reads a JSON-RPC response: a rejection would reach the dApp as a thrown error with no code.
  function request (method: unknown, params?: unknown): Promise<unknown> {
    counter += 1
    const id = String(counter)
    if (!allowed(request)) return failure(id, -32002, "The caller could not be attributed to this page's own script.")
    if (typeof method !== 'string' || method.length === 0 || method.length > 64) return failure(id, -32600, 'A method name is required.')
    if (params !== undefined && params !== null && typeof params !== 'object') return failure(id, -32602, 'params must be an object or an array if provided.')
    let pending: Promise<BitcoinReply>
    try {
      pending = send(method, params === null ? undefined : params)
    } catch {
      return failure(id, -32602, "The request's parameters could not be sent.")
    }
    return pending.then(
      (reply) => {
        if (typeof reply === 'object' && reply !== null && reply.ok === true) return { jsonrpc: '2.0', id, result: reply.result === undefined ? null : reply.result }
        const code = typeof reply === 'object' && reply !== null && !reply.ok && Number.isInteger(reply.code) ? reply.code : -32603
        const message = typeof reply === 'object' && reply !== null && !reply.ok && typeof reply.message === 'string' ? reply.message : 'Internal error'
        return { jsonrpc: '2.0', id, error: { code, message } }
      },
      () => ({ jsonrpc: '2.0', id, error: { code: -32603, message: 'Internal error' } })
    )
  }

  // The wallet never changes under a page from the outside, so a listener is accepted and has nothing to hear.
  function addListener (): () => void { return () => {} }

  const provider: Record<string, unknown> = {}
  Object.defineProperties(provider, {
    request: { value: request, writable: false, configurable: false, enumerable: true },
    addListener: { value: addListener, writable: false, configurable: false, enumerable: true }
  })

  // The path the library resolves an id by: `window.OrivonProviders.BitcoinProvider`. Writable and configurable, as another script may take the name.
  const namespace: Record<string, unknown> = {}
  Object.defineProperty(namespace, 'BitcoinProvider', { value: provider, writable: true, configurable: true, enumerable: true })
  Object.defineProperty(target, 'OrivonProviders', { value: namespace, writable: true, configurable: true, enumerable: true })

  const entry = Object.freeze({
    id: ID,
    name: 'Orivon',
    icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PHJlY3Qgd2lkdGg9Ijk2IiBoZWlnaHQ9Ijk2IiByeD0iMjAiIGZpbGw9IiMxYjFmMmEiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSIyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjN2FhMmZmIiBzdHJva2Utd2lkdGg9IjkiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSI3IiBmaWxsPSIjN2FhMmZmIi8+PC9zdmc+'
  })
  try {
    const held = host['btc_providers']
    if (Array.isArray(held)) {
      if (!held.some((other) => typeof other === 'object' && other !== null && (other as { id?: unknown }).id === ID)) held.push(entry)
    } else if (held === undefined) {
      Object.defineProperty(target, 'btc_providers', { value: [entry], writable: true, configurable: true, enumerable: true })
    }
  } catch { /* a page that locked the list keeps it; the provider is still reachable by its id */ }
}

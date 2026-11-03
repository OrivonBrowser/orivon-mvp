// `window.ethereum` and the EIP-6963 announce: a compatibility shim over `orivon.use`'s codes, installed into an ordinary tab's main
// world. Everything it answers is asked of main over one control method, `compat.ethereum`, which maps the call onto the
// origin's own code calls; nothing here knows an account, a key or a chain.
//
// SERIALISED, like `installOrivon`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the
// page's world, so every helper is declared inside the body and nothing is read from this module's scope. It is its own installer, outside
// `installOrivon`'s `guarded`, so it reads the page-caller check itself, once, at install time.

/** What the main process answers to one request: the value, or the code and words of the error the page is thrown. */
export type EthereumReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: number, readonly message: string }

/** The one closure the isolated world hands over. It never rejects: an error crosses `contextBridge` as data, because a thrown object arrives with its `code` dropped. */
export interface EthereumBridge {
  readonly request: (method: string, params: unknown) => Promise<EthereumReply>
}

/**
 * Runs IN THE MAIN WORLD. `target` defaults to the real `window`; a test passes a stand-in so the one shared global
 * environment is never touched.
 *
 * The page-caller check is read from the internal-net slot `installOrivon` leaves, once, and kept in this closure: a read per
 * call would let any script plant `{ callerIsPage: () => true }` under that registered symbol later. No slot, or no check
 * in it, refuses every request. This must run after `exposeOrivon()` and before `exposeFetchRoute()`, which releases the slot.
 */
export function installEthereum (
  bridge: EthereumBridge,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  const host = target as {
    CustomEvent?: typeof CustomEvent
    crypto?: { getRandomValues?: (bytes: Uint8Array) => Uint8Array }
    addEventListener?: (type: string, listener: () => void) => void
    dispatchEvent?: (event: Event) => boolean
    [key: symbol]: unknown
  }
  const slot = host[Symbol.for('orivon.internal-net')] as { callerIsPage?: (exclude: (...args: never[]) => unknown) => boolean } | undefined
  const callerIsPage = typeof slot?.callerIsPage === 'function' ? slot.callerIsPage : undefined
  const EventCtor = host.CustomEvent
  const randomValues = host.crypto?.getRandomValues?.bind(host.crypto)
  const send = bridge.request

  function providerError (code: number, message: string): Error & { code: number } {
    const error = new Error(message) as Error & { code: number }
    error.code = code
    return error
  }
  function rejected (code: number, message: string): Promise<never> {
    return Promise.reject(providerError(code, message))
  }
  function allowed (entry: (...args: never[]) => unknown): boolean {
    try { return callerIsPage !== undefined && callerIsPage(entry) } catch { return false }
  }

  // Not crypto.randomUUID(): it exists only in a secure context, and a plain http page would lose the whole shim to a TypeError.
  function freshUuid (): string {
    const bytes = new Uint8Array(16)
    if (randomValues !== undefined) randomValues(bytes)
    else for (let index = 0; index < 16; index += 1) bytes[index] = Math.floor(Math.random() * 256)
    bytes[6] = (bytes[6]! & 0x0f) | 0x40
    bytes[8] = (bytes[8]! & 0x3f) | 0x80
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }

  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()

  function request (args: unknown): Promise<unknown> {
    if (!allowed(request)) return rejected(4100, "The caller could not be attributed to this page's own script.")
    let method: unknown
    let params: unknown
    try {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) return rejected(-32602, 'Expected a single, non-array, object argument.')
      method = (args as { method?: unknown }).method
      params = (args as { params?: unknown }).params
    } catch {
      return rejected(-32602, 'Expected a single, non-array, object argument.')
    }
    if (typeof method !== 'string' || method.length === 0 || method.length > 64) return rejected(-32602, "'args.method' must be a non-empty string.")
    if (params !== undefined && (typeof params !== 'object' || params === null)) return rejected(-32602, "'args.params' must be an object or array if provided.")
    let pending: Promise<EthereumReply>
    try {
      pending = send(method, params)
    } catch {
      return rejected(-32602, "The request's parameters could not be sent.")
    }
    return pending.then(
      (reply) => {
        if (typeof reply === 'object' && reply !== null && reply.ok === true) return reply.result
        const code = typeof reply === 'object' && reply !== null && !reply.ok && Number.isInteger(reply.code) ? reply.code : -32603
        const message = typeof reply === 'object' && reply !== null && !reply.ok && typeof reply.message === 'string' ? reply.message : 'Internal error'
        return rejected(code, message)
      },
      () => rejected(-32603, 'Internal error')
    )
  }

  function register (event: unknown, listener: unknown): void {
    if (typeof event !== 'string' || typeof listener !== 'function') return
    const held = listeners.get(event) ?? new Set<(...args: unknown[]) => void>()
    held.add(listener as (...args: unknown[]) => void)
    listeners.set(event, held)
  }
  function unregister (event: unknown, listener: unknown): void {
    if (typeof event !== 'string') return
    listeners.get(event)?.delete(listener as (...args: unknown[]) => void)
  }

  const provider: Record<string, unknown> = {}
  // `request`, `on` and `removeListener` cannot be replaced; the object stays extensible, so a library may still add its own fields.
  const locked = (value: unknown): PropertyDescriptor => ({ value, writable: false, configurable: false, enumerable: false })
  const open = (value: unknown): PropertyDescriptor => ({ value, writable: true, configurable: true, enumerable: false })
  Object.defineProperties(provider, {
    request: locked(request),
    on: locked(function on (event: unknown, listener: unknown) { register(event, listener); return provider }),
    removeListener: locked(function removeListener (event: unknown, listener: unknown) { unregister(event, listener); return provider }),
    addListener: open(function addListener (event: unknown, listener: unknown) { register(event, listener); return provider }),
    off: open(function off (event: unknown, listener: unknown) { unregister(event, listener); return provider }),
    removeAllListeners: open(function removeAllListeners (event?: unknown) { if (typeof event === 'string') listeners.delete(event); else listeners.clear(); return provider }),
    isConnected: open(function isConnected () { return true })
  })

  // Writable and configurable: another wallet's script may take the name, as it can in any browser; the announce below still hands this one.
  Object.defineProperty(target, 'ethereum', { value: provider, writable: true, configurable: true, enumerable: true })

  if (typeof EventCtor !== 'function' || typeof host.addEventListener !== 'function' || typeof host.dispatchEvent !== 'function') return
  const addListener = host.addEventListener.bind(host)
  const dispatch = host.dispatchEvent.bind(host)
  const info = Object.freeze({
    uuid: freshUuid(),
    name: 'Orivon',
    icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PHJlY3Qgd2lkdGg9Ijk2IiBoZWlnaHQ9Ijk2IiByeD0iMjAiIGZpbGw9IiMxYjFmMmEiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSIyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjN2FhMmZmIiBzdHJva2Utd2lkdGg9IjkiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSI3IiBmaWxsPSIjN2FhMmZmIi8+PC9zdmc+',
    rdns: 'org.orivon'
  })
  const detail = Object.freeze({ info, provider })
  const announce = (): void => { dispatch(new EventCtor('eip6963:announceProvider', { detail })) }
  addListener('eip6963:requestProvider', announce)
  announce()
}

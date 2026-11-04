// `window.nostr` (NIP-07): a compatibility shim over the `NOSTR_0_1` code, installed into an ordinary tab's main world. Everything it
// answers is asked of main over one control method, `compat.nostr`, which maps the call onto the origin's own code calls; nothing here
// knows an account, a key or a relay, and nothing here signs.
//
// SERIALISED, like `installOrivon`: `contextBridge.executeInMainWorld` takes this function's source and evaluates it fresh in the
// page's world, so every helper is declared inside the body and nothing is read from this module's scope. It is its own installer, outside
// `installOrivon`'s `guarded`, so it reads the page-caller check itself, once, at install time.

/** What the main process answers to one request: the value, or the code and words of the error the page is thrown. */
export type NostrReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: string, readonly message: string }

/** The one closure the isolated world hands over. It never rejects: an error crosses `contextBridge` as data, because a thrown object arrives with its `code` dropped. */
export interface NostrBridge {
  readonly request: (method: string, params: unknown) => Promise<NostrReply>
}

/**
 * Runs IN THE MAIN WORLD. `target` defaults to the real `window`; a test passes a stand-in so the one shared global
 * environment is never touched.
 *
 * The page-caller check is read from the internal-net slot `installOrivon` leaves, once, and kept in this closure: a read per
 * call would let any script plant `{ callerIsPage: () => true }` under that registered symbol later. No slot, or no check
 * in it, refuses every request. This must run after `exposeOrivon()` and before `exposeFetchRoute()`, which releases the slot.
 */
export function installNostr (
  bridge: NostrBridge,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  const slot = (target as { [key: symbol]: unknown })[Symbol.for('orivon.internal-net')] as { callerIsPage?: (exclude: (...args: never[]) => unknown) => boolean } | undefined
  const callerIsPage = typeof slot?.callerIsPage === 'function' ? slot.callerIsPage : undefined
  const send = bridge.request

  function failure (code: string, message: string): Promise<never> {
    const error = new Error(message) as Error & { code: string }
    error.code = code
    return Promise.reject(error)
  }
  function allowed (entry: (...args: never[]) => unknown): boolean {
    try { return callerIsPage !== undefined && callerIsPage(entry) } catch { return false }
  }
  /** One request of the page. `entry` is the method the page called, so the caller check starts above it. */
  function ask (entry: (...args: never[]) => unknown, method: string, params: unknown): Promise<unknown> {
    if (!allowed(entry)) return failure('denied', "The caller could not be attributed to this page's own script.")
    let pending: Promise<NostrReply>
    try {
      pending = send(method, params)
    } catch {
      return failure('invalid', "The request's parameters could not be sent.")
    }
    return pending.then(
      (reply) => {
        if (typeof reply === 'object' && reply !== null && reply.ok === true) return reply.result
        const refused = typeof reply === 'object' && reply !== null && !reply.ok
        return failure(refused && typeof reply.code === 'string' ? reply.code : 'internal', refused && typeof reply.message === 'string' ? reply.message : 'Internal error')
      },
      () => failure('internal', 'Internal error')
    )
  }

  function getPublicKey (): Promise<unknown> { return ask(getPublicKey, 'getPublicKey', undefined) }
  function getRelays (): Promise<unknown> { return ask(getRelays, 'getRelays', undefined) }
  function signEvent (event: unknown): Promise<unknown> { return ask(signEvent, 'signEvent', [event]) }
  function encrypt (pubkey: unknown, plaintext: unknown): Promise<unknown> { return ask(encrypt, 'nip44.encrypt', [pubkey, plaintext]) }
  function decrypt (pubkey: unknown, ciphertext: unknown): Promise<unknown> { return ask(decrypt, 'nip44.decrypt', [pubkey, ciphertext]) }
  // NIP-04 is named so a client sees why it is refused, and never answered with NIP-44's cipher: its messages are not authenticated.
  function legacyEncrypt (): Promise<never> { return failure('unavailable', 'NIP-04 is not supported: its messages are not authenticated. Use NIP-44.') }
  function legacyDecrypt (): Promise<never> { return failure('unavailable', 'NIP-04 is not supported: its messages are not authenticated. Use NIP-44.') }

  const open = (value: unknown): PropertyDescriptor => ({ value, writable: true, configurable: true, enumerable: true })
  const nip44 = Object.defineProperties({}, { encrypt: open(encrypt), decrypt: open(decrypt) })
  const nip04 = Object.defineProperties({}, { encrypt: open(legacyEncrypt), decrypt: open(legacyDecrypt) })
  const provider = Object.defineProperties({}, { getPublicKey: open(getPublicKey), signEvent: open(signEvent), getRelays: open(getRelays), nip44: open(nip44), nip04: open(nip04) })

  // Writable and configurable: another wallet's script may take the name, as it can in any browser.
  Object.defineProperty(target, 'nostr', { value: provider, writable: true, configurable: true, enumerable: true })
}

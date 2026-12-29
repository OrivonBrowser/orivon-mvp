// `orivon.id.requestIdentity`: an alias of NOSTR_0_1 over the two round trips of `orivon.use`, so its grant is the one behind
// `window.nostr` (README.md's Design notes). SERIALISED into the main world: it takes what it needs from the shared slot
// (./main-world-errors.ts makes it).

import type { OrivonErrorCode } from '../../contracts/errors.js'
import type { MainWorldBridge, OrivonLimits, SurfaceBuilders } from './main-world-bridges.js'

export function installSurfaceIdentity (
  _limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  'strict in the page'
  const builders = (target as Record<symbol, SurfaceBuilders>)[Symbol.for('orivon.surface-builders')] as SurfaceBuilders
  const { toOrivonError, callRevived, guarded } = builders
  const { field, isArray, freeze, charCodeAt, ownKeys } = builders.values
  const IDENTITY_CODE = 'NOSTR_0_1'

  let identities = 0
  const idError = (code: OrivonErrorCode, message: string): Error => toOrivonError(code, { message: `orivon.id: ${message}` })
  /** The 32 bytes of the lower-case hexadecimal key `NOSTR_0_1.getPublicKey` answers, or a refusal: nothing else becomes a key. */
  function keyBytes (answer: unknown): Uint8Array {
    const hex = field(answer, 'hex')
    const bytes = new Uint8Array(32)
    for (let i = 0; i < 64; i++) {
      const c = typeof hex === 'string' && hex.length === 64 ? charCodeAt(hex, i) : -1
      const digit = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : -1
      if (digit < 0) throw idError('unavailable', 'the Account gave no Nostr key')
      bytes[i >> 1] = i % 2 === 0 ? digit * 16 : (bytes[i >> 1] as number) + digit
    }
    return bytes
  }
  /** NIP-01's four fields in the module's spelling, from own data properties only; any other field is refused, so a page cannot name the key it signs as. */
  function identityEvent (event: unknown): object {
    if (typeof event !== 'object' || event === null || isArray(event)) throw idError('invalid', 'an event must be an object')
    const keys = ownKeys(event)
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 'created_at' && keys[i] !== 'kind' && keys[i] !== 'tags' && keys[i] !== 'content') throw idError('invalid', 'an event has only created_at, kind, tags and content')
    return { createdAt: field(event, 'created_at'), kind: field(event, 'kind'), tags: field(event, 'tags'), content: field(event, 'content') }
  }
  /** A frozen `IdentityHandle` over the functions of `NOSTR_0_1` the question granted: README.md's Design notes say what its calls and `closed` mean when the grant goes. `callCode` is one of them, revived: the rejection of a refused call carries its `code`. */
  function buildIdentity (granted: { getPublicKey: boolean, signEvent: boolean }, callCode: (fn: string, args: unknown[]) => Promise<unknown>): object {
    let ended: 'closed' | 'revoked' | undefined
    let resolveClosed = (): void => {}
    let rejectClosed = (_error: unknown): void => {}
    const closed = new Promise<void>((resolve, reject) => { resolveClosed = resolve; rejectClosed = reject })
    closed.catch(() => {})
    const revokedError = (): Error => idError('revoked', 'the grant behind this identity was withdrawn')
    function end (how: 'closed' | 'revoked'): void {
      if (ended !== undefined) return
      ended = how
      if (how === 'closed') resolveClosed(); else rejectClosed(revokedError())
    }
    /** A denial is the person's Reject or a grant taken away; getPublicKey asks nothing, so only the second can deny it, and asking for it again tells the two apart for a signature. */
    async function grantGone (fn: string): Promise<boolean> {
      if (fn === 'getPublicKey') return true
      if (!granted.getPublicKey) return false
      try { await callCode('getPublicKey', []); return false } catch (error) { return field(error, 'code') === 'denied' }
    }
    async function run (fn: 'getPublicKey' | 'signEvent', args: unknown[]): Promise<unknown> {
      if (ended !== undefined) throw ended === 'closed' ? idError('closed', 'this identity is closed') : revokedError()
      if (!granted[fn]) throw toOrivonError('denied')
      try {
        return await callCode(fn, args)
      } catch (error) {
        if (field(error, 'code') !== 'denied' || !(await grantGone(fn))) throw error
        end('revoked')
        throw revokedError()
      }
    }
    return freeze({
      __proto__: null,
      id: `identity-${++identities}`,
      kind: 'nostr',
      closed,
      close: guarded(async () => { end('closed') }),
      publicKey: guarded(async () => keyBytes(await run('getPublicKey', []))),
      signEvent: guarded(async (event: unknown) => {
        const signed = await run('signEvent', [identityEvent(event)])
        return { id: field(signed, 'id'), pubkey: field(signed, 'pubkey'), created_at: field(signed, 'createdAt'), kind: field(signed, 'kind'), tags: field(signed, 'tags'), content: field(signed, 'content'), sig: field(signed, 'sig') }
      })
    })
  }

  function makeRequestIdentity (bridge: Pick<MainWorldBridge, 'useRequest' | 'useCall'>): (opts: unknown) => Promise<object | null> {
    /** One `use.request` for the key and the right to sign, asked as `orivon.use` asks. Only the kind 'nostr' exists; any other answers null before anything is asked. */
    async function requestIdentity (opts: unknown): Promise<object | null> {
      if (field(opts, 'kind') !== 'nostr') return null
      const spec = field(await callRevived(bridge.useRequest([IDENTITY_CODE], ['public-key', 'sign'])), 0)
      const names = field(spec, 'functions')
      if (field(spec, 'code') !== IDENTITY_CODE || !isArray(names)) return null
      const granted = { getPublicKey: false, signEvent: false }
      for (let i = 0, count = field(names, 'length') as number; i < count; i++) {
        const name = field(names, i)
        if (name === 'getPublicKey') granted.getPublicKey = true
        else if (name === 'signEvent') granted.signEvent = true
      }
      if (!granted.getPublicKey && !granted.signEvent) return null
      return buildIdentity(granted, async (fn, args) => await callRevived(bridge.useCall(IDENTITY_CODE, fn, args)))
    }
    return requestIdentity
  }

  builders.makeRequestIdentity = makeRequestIdentity
}

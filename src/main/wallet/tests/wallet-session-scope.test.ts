// Every question the wallet puts to an Account for one call travels in that call's scope: the call it serves and a signal the flow ends when the person cancels or
// the page leaves. A question with no such signal would wait on an Account that never answers for as long as the router allows, holding the sheet, the nonce
// place and a place among the calls in flight.
import { describe, expect, it, vi } from 'vitest'
import type { AccountProvider, CallScope, KeyResult } from '../../../wallet/account.js'
import type { ProviderContext } from '../../standards/standard-router.js'
import { heldKeyState, keyReaderOf, pinningKeys, scopeOf } from '../wallet-session.js'
import type { Session } from '../wallet-session.js'

const KEY = new Uint8Array(33).fill(2)
const OTHER = new Uint8Array(33).fill(3)
const context = (): ProviderContext => ({ depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal })

/** An Account that gives `answer` and remembers the scope of each question. */
function accountGiving (answer: KeyResult | (() => Promise<KeyResult>)) {
  const scopes: Array<CallScope | undefined> = []
  const accountGetKey = vi.fn(async (_id: string, _request: unknown, scope?: CallScope): Promise<KeyResult> => {
    scopes.push(scope)
    return typeof answer === 'function' ? await answer() : answer
  })
  return { account: { accountGetKey } as unknown as AccountProvider, scopes }
}

const sessionOf = (account: AccountProvider, scope?: CallScope): Pick<Session, 'address' | 'account' | 'publicKey' | 'scope'> =>
  ({ address: { accountId: 'x', scheme: 'secp256k1-ecdsa', path: 'm/0' } as Session['address'], account, publicKey: KEY, ...(scope === undefined ? {} : { scope }) })

describe('the scope of a call', () => {
  it('serves the call and ends when it is stopped', () => {
    const served = context()
    const { scope, stop } = scopeOf(served)
    expect(scope.serving).toBe(served)
    expect(scope.signal?.aborted).toBe(false)
    stop()
    expect(scope.signal?.aborted).toBe(true)
  })

  it('is its own for each call: stopping one leaves another', () => {
    const first = scopeOf(context())
    const second = scopeOf(context())
    first.stop()
    expect(second.scope.signal?.aborted).toBe(false)
  })
})

describe('the reader of an Account\'s keys', () => {
  it('asks in the scope it was given, so a read made for a call ends with the call', async () => {
    const { account, scopes } = accountGiving({ ok: true, publicKey: KEY })
    const { scope } = scopeOf(context())
    expect(await keyReaderOf(account, 'x', scope)('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    expect(scopes).toEqual([scope])
  })

  it('answers null when the Account gives no key or throws', async () => {
    const refused = accountGiving({ ok: false, reason: 'unknown-account' })
    expect(await keyReaderOf(refused.account, 'x')('secp256k1-ecdsa', 'm/0')).toBeNull()
    const failing = accountGiving(async () => { throw new Error('gone') })
    expect(await keyReaderOf(failing.account, 'x')('secp256k1-ecdsa', 'm/0')).toBeNull()
  })
})

describe('the look at the key the person confirmed', () => {
  it('asks in the session\'s scope, so Cancel ends it', async () => {
    const { account, scopes } = accountGiving({ ok: true, publicKey: KEY })
    const { scope, stop } = scopeOf(context())
    expect(await heldKeyState(sessionOf(account, scope))).toBe('same')
    expect(scopes).toEqual([scope])
    stop()
    expect(scopes[0]?.signal?.aborted).toBe(true)
  })

  it('says changed for another key and needs-setup when the Account says it cannot be trusted now', async () => {
    expect(await heldKeyState(sessionOf(accountGiving({ ok: true, publicKey: OTHER }).account))).toBe('changed')
    expect(await heldKeyState(sessionOf(accountGiving({ ok: false, reason: 'needs-setup' }).account))).toBe('needs-setup')
  })
})

describe('the keys a call has asked its Account for', () => {
  /** A reader that answers from `keys` (null for a path it holds none of) and counts every question put to the Account. */
  function reader (keys: Record<string, Uint8Array | null | 'throws'>) {
    const asked: string[] = []
    const read = async (_scheme: string, path: string): Promise<Uint8Array | null> => {
      asked.push(path)
      const answer = keys[path] ?? null
      if (answer === 'throws') throw new Error('the Account is gone')
      return answer
    }
    return { read, asked }
  }

  it('asks the Account once for a key however often it is read, and gives every read the first answer', async () => {
    const { read, asked } = reader({ 'm/0': KEY })
    const keys = pinningKeys(read)
    expect(await keys.readKey('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    expect(await keys.readKey('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    expect(keys.pinned('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    expect(asked).toEqual(['m/0'])
  })

  it('asks once for reads that are in flight together', async () => {
    const { read, asked } = reader({ 'm/0': KEY })
    const keys = pinningKeys(read)
    const answers = await Promise.all([keys.readKey('secp256k1-ecdsa', 'm/0'), keys.readKey('secp256k1-ecdsa', 'm/0')])
    expect(answers).toEqual([KEY, KEY])
    expect(asked).toEqual(['m/0'])
  })

  it('holds a key per scheme and path, and says undefined for a key nobody asked for, so that a check can tell never asked from not given', async () => {
    const { read } = reader({ 'm/0': KEY })
    const keys = pinningKeys(read)
    expect(keys.pinned('secp256k1-ecdsa', 'm/0')).toBeUndefined()
    await keys.readKey('secp256k1-ecdsa', 'm/0')
    expect(keys.pinned('secp256k1-schnorr', 'm/0')).toBeUndefined()
    expect(keys.pinned('secp256k1-ecdsa', 'm/1')).toBeUndefined()
  })

  it('holds a refusal as it holds a key: null, and the Account is not asked again, so a later answer is not believed over it', async () => {
    const answers: Record<string, Uint8Array | null | 'throws'> = { 'm/0': null, 'm/1': 'throws' }
    const { read, asked } = reader(answers)
    const keys = pinningKeys(read)
    expect(await keys.readKey('secp256k1-ecdsa', 'm/0')).toBeNull()
    expect(await keys.readKey('secp256k1-ecdsa', 'm/1')).toBeNull()
    answers['m/0'] = KEY
    answers['m/1'] = KEY
    expect(await keys.readKey('secp256k1-ecdsa', 'm/0')).toBeNull()
    expect(await keys.readKey('secp256k1-ecdsa', 'm/1')).toBeNull()
    expect(keys.pinned('secp256k1-ecdsa', 'm/0')).toBeNull()
    expect(keys.pinned('secp256k1-ecdsa', 'm/1')).toBeNull()
    expect(asked).toEqual(['m/0', 'm/1'])
  })

  it('holds the key the call read before it was made, and never asks for it', async () => {
    const { read, asked } = reader({ 'm/0': OTHER })
    const keys = pinningKeys(read, { scheme: 'secp256k1-ecdsa', path: 'm/0', key: KEY })
    expect(keys.pinned('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    expect(await keys.readKey('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    expect(asked).toEqual([])
  })

  it('gives copies: a caller that changes the bytes it was given changes nobody\'s key', async () => {
    const { read } = reader({ 'm/0': Uint8Array.from(KEY) })
    const keys = pinningKeys(read)
    const first = await keys.readKey('secp256k1-ecdsa', 'm/0')
    first?.fill(9)
    expect(keys.pinned('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
    const pinnedCopy = keys.pinned('secp256k1-ecdsa', 'm/0')
    pinnedCopy?.fill(7)
    expect(await keys.readKey('secp256k1-ecdsa', 'm/0')).toEqual(KEY)
  })
})

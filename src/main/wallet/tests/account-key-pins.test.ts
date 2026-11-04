import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { ACCOUNT_KEYS_FILE, MAX_PINS_PER_ACCOUNT, accountKeyPinsOf, createAccountKeyPins, scopedPins } from '../account-key-pins.js'

const A = 'integration:https://a.example#keys'
const B = 'integration:https://b.example#keys'
const NAME = 'one\nsecp256k1-ecdsa\nm/9\'/0\'/0\'/0/0'
const K1 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 1)
const K2 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 80)
const X1 = Uint8Array.from({ length: 32 }, (_unused, at) => at + 3)

const folders: string[] = []
function folder (): string {
  const made = mkdtempSync(join(tmpdir(), 'orivon-key-pins-'))
  folders.push(made)
  return made
}
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

describe('the keys an installed Account first answered', () => {
  it('holds a key for a name of a principal, and nothing for another name or another principal', () => {
    const pins = createAccountKeyPins({ log: () => {} })
    expect(pins.put(A, NAME, K1)).toBe(true)
    expect(pins.get(A, NAME)).toEqual(K1)
    expect(pins.get(A, `${NAME}1`)).toBeUndefined()
    expect(pins.get(B, NAME)).toBeUndefined()
  })

  it('gives a copy, so a caller cannot change what is held', () => {
    const pins = createAccountKeyPins({ log: () => {} })
    pins.put(A, NAME, K1)
    pins.get(A, NAME)?.fill(0)
    expect(pins.get(A, NAME)).toEqual(K1)
  })

  it('is held again by a new store over the same folder, so a restart does not let an Account answer another key', () => {
    const dir = folder()
    const first = createAccountKeyPins({ dir, log: () => {} })
    expect(first.put(A, NAME, K1)).toBe(true)
    expect(first.put(A, 'two\nsecp256k1-schnorr\nm/9', X1)).toBe(true)
    const again = createAccountKeyPins({ dir, log: () => {} })
    expect(again.get(A, NAME)).toEqual(K1)
    expect(again.get(A, 'two\nsecp256k1-schnorr\nm/9')).toEqual(X1)
    expect(JSON.parse(readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8'))).toMatchObject({ version: 1 })
  })

  it('is a private session\'s copy of the profile\'s: read, held in memory, and never written back', () => {
    const dir = folder()
    createAccountKeyPins({ dir, log: () => {} }).put(A, NAME, K1)
    const before = readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8')
    const copy = createAccountKeyPins({ dir, writable: false, log: () => {} })
    expect(copy.get(A, NAME)).toEqual(K1)
    expect(copy.put(A, 'new\nsecp256k1-ecdsa\nm/1', K2)).toBe(true)
    expect(copy.get(A, 'new\nsecp256k1-ecdsa\nm/1')).toEqual(K2)
    expect(readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8')).toBe(before)
    expect(createAccountKeyPins({ dir, log: () => {} }).get(A, 'new\nsecp256k1-ecdsa\nm/1')).toBeUndefined()
  })

  it('never evicts a key: past the limit a new one is refused and the old ones stay', () => {
    const pins = createAccountKeyPins({ log: () => {} })
    for (let at = 0; at < MAX_PINS_PER_ACCOUNT; at += 1) expect(pins.put(A, `one\nsecp256k1-ecdsa\nm/${String(at)}`, K1)).toBe(true)
    expect(pins.put(A, 'one\nsecp256k1-ecdsa\nm/over', K1)).toBe(false)
    expect(pins.get(A, 'one\nsecp256k1-ecdsa\nm/0')).toEqual(K1)
    expect(pins.put(B, NAME, K1)).toBe(true)
  })

  it('keeps only the principals it is told to, and writes that', () => {
    const dir = folder()
    const pins = createAccountKeyPins({ dir, log: () => {} })
    pins.put(A, NAME, K1)
    pins.put(B, NAME, K2)
    pins.keepOnly(new Set([B]))
    expect(pins.get(A, NAME)).toBeUndefined()
    expect(createAccountKeyPins({ dir, log: () => {} }).get(B, NAME)).toEqual(K2)
    expect(createAccountKeyPins({ dir, log: () => {} }).get(A, NAME)).toBeUndefined()
  })

  it('refuses a key it could not write, and holds nothing for it', () => {
    const dir = folder()
    const log = vi.fn()
    // A file where the folder should be.
    writeFileSync(join(dir, 'wallet'), 'x')
    const pins = createAccountKeyPins({ dir: join(dir, 'wallet'), log })
    expect(pins.put(A, NAME, K1)).toBe(false)
    expect(pins.get(A, NAME)).toBeUndefined()
    expect(log).toHaveBeenCalled()
  })

  it.each([
    'not json',
    '{"version":2,"pins":{}}',
    '{"version":1,"pins":[]}',
    `{"version":1,"pins":{"${A}":{"${NAME.replace(/\n/g, '\\n')}":"zz"}}}`,
    `{"version":1,"pins":{"${A}":{"${NAME.replace(/\n/g, '\\n')}":"${'ab'.repeat(40)}"}}}`,
    `{"version":1,"pins":{"not a principal":{"x":"${'ab'.repeat(33)}"}}}`
  ])('sets aside a file it cannot trust and starts with none: %s', (text) => {
    const dir = folder()
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), text)
    const log = vi.fn()
    const pins = createAccountKeyPins({ dir, log, now: () => 7 })
    expect(pins.get(A, NAME)).toBeUndefined()
    expect(readdirSync(dir)).toEqual([`${ACCOUNT_KEYS_FILE}.unreadable-7`])
    expect(log).toHaveBeenCalled()
  })

  it('leaves a file it cannot trust where it is in a private session', () => {
    const dir = folder()
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), 'not json')
    expect(createAccountKeyPins({ dir, writable: false, log: () => {} }).get(A, NAME)).toBeUndefined()
    expect(readdirSync(dir)).toEqual([ACCOUNT_KEYS_FILE])
  })

  it('scopes a store to one principal', () => {
    const pins = createAccountKeyPins({ log: () => {} })
    const scoped = scopedPins(pins, A)
    scoped.put(NAME, K1)
    expect(pins.get(A, NAME)).toEqual(K1)
    expect(scopedPins(pins, B).get(NAME)).toBeUndefined()
  })
})

describe('the store of a process', () => {
  function context (userData: string, entries: () => Array<{ principal?: string }>, privateSession = false) {
    const listeners = new Set<() => void>()
    const ctx = { app: { getPath: () => userData }, privateSession, integrations: { entries, onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } } } as unknown as SubsystemContext
    return { ctx, changed: () => { for (const listener of listeners) listener() } }
  }

  it('forgets the keys of an Account when it is removed, so a reinstall starts with none', () => {
    const userData = folder()
    mkdirSync(join(userData, 'wallet'))
    let rows: Array<{ principal?: string }> = [{ principal: A }, { principal: B }]
    const { ctx, changed } = context(userData, () => rows)
    const pins = accountKeyPinsOf(ctx)
    pins.put(A, NAME, K1)
    pins.put(B, NAME, K2)
    rows = [{ principal: B }]
    changed()
    expect(pins.get(A, NAME)).toBeUndefined()
    rows = [{ principal: A }, { principal: B }]
    changed()
    expect(pins.get(A, NAME)).toBeUndefined()
    expect(pins.get(B, NAME)).toEqual(K2)
    expect(accountKeyPinsOf(ctx)).toBe(pins)
  })

  it('drops the keys of an Account the registry no longer lists when it starts', () => {
    const userData = folder()
    createAccountKeyPins({ dir: join(userData, 'wallet'), log: () => {} }).put(A, NAME, K1)
    const { ctx } = context(userData, () => [{ principal: B }])
    expect(accountKeyPinsOf(ctx).get(A, NAME)).toBeUndefined()
  })

  it('reads a private session\'s copy and writes nothing', () => {
    const userData = folder()
    createAccountKeyPins({ dir: join(userData, 'wallet'), log: () => {} }).put(A, NAME, K1)
    const before = readFileSync(join(userData, 'wallet', ACCOUNT_KEYS_FILE), 'utf8')
    const { ctx } = context(userData, () => [{ principal: A }], true)
    const pins = accountKeyPinsOf(ctx)
    expect(pins.get(A, NAME)).toEqual(K1)
    pins.put(A, 'x\nsecp256k1-ecdsa\nm/1', K2)
    expect(readFileSync(join(userData, 'wallet', ACCOUNT_KEYS_FILE), 'utf8')).toBe(before)
  })
})

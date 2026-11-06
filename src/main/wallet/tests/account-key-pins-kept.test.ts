import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_KEYS_FILE, createAccountKeyPins, settlePins } from '../account-key-pins.js'
import type { SettledRegistry } from '../account-key-pins.js'

const A = 'integration:https://a.example#keys'
const B = 'integration:https://b.example#keys'
const C = 'integration:https://c.example#keys'
const NAME = 'one\nsecp256k1-ecdsa\nm/9\'/0\'/0\'/0/0'
const NAME2 = 'two\nsecp256k1-ecdsa\nm/9\'/0\'/0\'/0/1'
const K1 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 1)
const K2 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 80)

/** Entries a newer build or a hand edit could have left: spaced, numbered and keyed as JSON.stringify never writes them. */
const UNREAD_PINS = `"${C}":{ ${JSON.stringify(NAME)}: "not hex",  "n": 1.0 }`
const FOREIGN = '"not a principal":{ "x": "00" }'

const folders: string[] = []
function folder (): string {
  const made = mkdtempSync(join(tmpdir(), 'orivon-key-pins-kept-'))
  folders.push(made)
  return made
}
afterEach(() => {
  for (const made of folders.splice(0)) {
    try { chmodSync(made, 0o700) } catch { /* gone */ }
    rmSync(made, { recursive: true, force: true })
  }
})

const textOf = (dir: string): string => readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8')
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** A folder whose file holds the pins of A and B, written as this build writes them, with the given members and flags put into it as the file has them. */
function profileWith (options: { readonly pins?: readonly string[], readonly flags?: readonly string[], readonly top?: string } = {}): string {
  const dir = folder()
  const pins = [`${JSON.stringify(A)}:{${JSON.stringify(NAME)}:"${hex(K1)}"}`, ...(options.pins ?? []), `${JSON.stringify(B)}:{${JSON.stringify(NAME)}:"${hex(K2)}"}`]
  writeFileSync(join(dir, ACCOUNT_KEYS_FILE), `{"version":1,\n "pins":{${pins.join(',\n  ')}},\n "changed":[${(options.flags ?? []).join(', ')}]${options.top ?? ''}}\n`)
  return dir
}

describe('a pin entry this build cannot read', () => {
  it('is in the file byte for byte after a readable pin is added and saved, in its place', () => {
    const dir = profileWith({ pins: [UNREAD_PINS, FOREIGN] })
    const pins = createAccountKeyPins({ dir, log: () => {} })
    expect(pins.get(A, NAME)).toEqual(K1)
    expect(pins.put(A, NAME2, K2)).toBe(true)
    const text = textOf(dir)
    expect(text).toContain(UNREAD_PINS)
    expect(text).toContain('"not a principal":{ "x": "00" }')
    expect(text.indexOf(A)).toBeLessThan(text.indexOf(C))
    expect(text.indexOf(FOREIGN)).toBeLessThan(text.indexOf(`"${B}"`))
    const again = createAccountKeyPins({ dir, log: () => {} })
    expect(again.get(A, NAME2)).toEqual(K2)
    expect(again.get(B, NAME)).toEqual(K2)
  })

  it('holds the Account to no key and is answered by none: the Account can pin nothing while its entry stays', () => {
    const dir = profileWith({ pins: [UNREAD_PINS] })
    const before = textOf(dir)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    expect(pins.get(C, NAME)).toBeUndefined()
    expect(pins.put(C, NAME, K1)).toBe(false)
    expect(pins.put(C, NAME2, K2)).toBe(false)
    expect(pins.get(C, NAME)).toBeUndefined()
    expect(textOf(dir)).toBe(before)
  })

  it('goes with the Account when it is removed, and the Account then starts with no key held; an entry that names no Account stays', () => {
    const dir = profileWith({ pins: [UNREAD_PINS, FOREIGN] })
    const pins = createAccountKeyPins({ dir, log: () => {} })
    pins.keepOnly(new Set([A, B]))
    const text = textOf(dir)
    expect(text).not.toContain(C)
    expect(text).toContain('"not a principal":{ "x": "00" }')
    const again = createAccountKeyPins({ dir, log: () => {} })
    expect(again.put(C, NAME, K2)).toBe(true)
    expect(again.get(C, NAME)).toEqual(K2)
    expect(textOf(dir)).toContain('"not a principal":{ "x": "00" }')
  })

  it('stays when an Account that is installed is left in the set to keep', () => {
    const dir = profileWith({ pins: [UNREAD_PINS] })
    createAccountKeyPins({ dir, log: () => {} }).keepOnly(new Set([A, B, C]))
    expect(textOf(dir)).toContain(UNREAD_PINS)
  })

  it('is kept, with the keys of the file this build does not know, when a flag is raised', () => {
    const dir = profileWith({ pins: [UNREAD_PINS], top: ',\n "note":{ "a": 1.50 }' })
    const pins = createAccountKeyPins({ dir, log: () => {} })
    pins.markChanged(A)
    const text = textOf(dir)
    expect(text).toContain(UNREAD_PINS)
    expect(text).toContain('"note":{ "a": 1.50 }')
    expect(createAccountKeyPins({ dir, log: () => {} }).changed(A)).toBe(true)
  })

  it('past the limit of Accounts is kept, not read, and not lost by a save', () => {
    const dir = folder()
    const members = Array.from({ length: 259 }, (_unused, at) => `${JSON.stringify(`integration:https://s${String(at)}.example#keys`)}:{${JSON.stringify(NAME)}:"${hex(K1)}"}`)
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), `{"version":1,"pins":{${members.join(',')}},"changed":[]}`)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    expect(pins.get('integration:https://s0.example#keys', NAME)).toEqual(K1)
    expect(pins.get('integration:https://s258.example#keys', NAME)).toBeUndefined()
    expect(pins.put(A, NAME, K2)).toBe(false)
    pins.markChanged('integration:https://s0.example#keys')
    const saved = JSON.parse(textOf(dir)) as { pins: Record<string, unknown> }
    expect(Object.keys(saved.pins)).toHaveLength(259)
  })
})

describe('a flag this build cannot read', () => {
  it('is in the file byte for byte, in its place, after another is raised and a principal is dropped', () => {
    const dir = profileWith({ flags: [JSON.stringify(A), '7', '"not a principal"', '{ "a": 1.0 }'] })
    const pins = createAccountKeyPins({ dir, log: () => {} })
    expect(pins.changed(A)).toBe(true)
    pins.markChanged(B)
    const text = textOf(dir)
    expect(text).toContain('7,"not a principal",{ "a": 1.0 }')
    expect(text).toContain(`"changed":[${JSON.stringify(A)},7,"not a principal",{ "a": 1.0 },${JSON.stringify(B)}]`)
    createAccountKeyPins({ dir, log: () => {} }).keepOnly(new Set([B]))
    expect(textOf(dir)).toContain('7,"not a principal",{ "a": 1.0 }')
    expect(createAccountKeyPins({ dir, log: () => {} }).changed(A)).toBe(false)
  })

  it('does not bring a flag back that an Account removed held twice', () => {
    const dir = profileWith({ flags: [JSON.stringify(A), JSON.stringify(A)] })
    createAccountKeyPins({ dir, log: () => {} }).keepOnly(new Set([B]))
    expect(createAccountKeyPins({ dir, log: () => {} }).changed(A)).toBe(false)
  })
})

describe('a file of keys this build cannot read as a whole', () => {
  it('is set aside byte for byte, and written over by nothing', () => {
    const dir = folder()
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), '{"version":2,"pins":{"x":1}}')
    const pins = createAccountKeyPins({ dir, log: () => {}, now: () => 9 })
    expect(readdirSync(dir)).toEqual([`${ACCOUNT_KEYS_FILE}.unreadable-9`])
    expect(readFileSync(join(dir, `${ACCOUNT_KEYS_FILE}.unreadable-9`), 'utf8')).toBe('{"version":2,"pins":{"x":1}}')
    expect(pins.put(A, NAME, K1)).toBe(true)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is not written over when it cannot be read: no key is believed until it can be, though a write would succeed', () => {
    const dir = folder()
    const text = `{"version":1,"pins":{${JSON.stringify(A)}:{${JSON.stringify(NAME)}:"${hex(K1)}"}},"changed":[]}`
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), text)
    chmodSync(join(dir, ACCOUNT_KEYS_FILE), 0o000)
    const log = vi.fn()
    const pins = createAccountKeyPins({ dir, log })
    expect(pins.put(B, NAME, K2)).toBe(false)
    pins.markChanged(B)
    chmodSync(join(dir, ACCOUNT_KEYS_FILE), 0o600)
    expect(readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8')).toBe(text)
    expect(readdirSync(dir)).toEqual([ACCOUNT_KEYS_FILE])
    expect(log).toHaveBeenCalled()
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is not written over when the folder refuses to move it, even after the folder allows a write', () => {
    const dir = folder()
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), 'not json')
    chmodSync(dir, 0o500)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    chmodSync(dir, 0o700)
    expect(pins.put(A, NAME, K1)).toBe(false)
    expect(readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8')).toBe('not json')
    expect(readdirSync(dir)).toEqual([ACCOUNT_KEYS_FILE])
  })
})

describe('what the log says of the entries kept', () => {
  it('is how many, and names no principal, name or key', () => {
    const dir = profileWith({ pins: [UNREAD_PINS, FOREIGN], flags: ['7'] })
    const lines: string[] = []
    createAccountKeyPins({ dir, log: (line) => { lines.push(line) } })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('3')
    expect(lines[0]).not.toMatch(/example|secp256k1|not hex/)
  })
})

describe('the size a file is written up to', () => {
  it('counts the newline the file ends with: a pin that would write a file the next start sets aside is refused', () => {
    const measured = folder()
    const wide = createAccountKeyPins({ dir: measured, log: () => {} })
    wide.put(A, NAME, K1)
    wide.put(A, NAME2, K2)
    const size = textOf(measured).length
    const dir = folder()
    const pins = createAccountKeyPins({ dir, log: () => {}, maxFileChars: size - 1 })
    expect(pins.put(A, NAME, K1)).toBe(true)
    expect(pins.put(A, NAME2, K2)).toBe(false)
    const again = createAccountKeyPins({ dir, log: () => {}, maxFileChars: size - 1 })
    expect(again.get(A, NAME)).toEqual(K1)
    expect(readdirSync(dir)).toEqual([ACCOUNT_KEYS_FILE])
  })
})

describe('why an Account is held to no key', () => {
  it('is told for an entry this build cannot read, with the way out, and logged once for the Account, naming no key', () => {
    const dir = profileWith({ pins: [UNREAD_PINS] })
    const lines: string[] = []
    const pins = createAccountKeyPins({ dir, log: (line) => { lines.push(line) } })
    lines.length = 0
    expect(pins.heldBack(A)).toBeUndefined()
    expect(pins.heldBack(C)).toMatch(/remove the Account and add it again/)
    expect(pins.put(C, NAME, K1)).toBe(false)
    expect(pins.put(C, NAME2, K2)).toBe(false)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(C)
    expect(lines[0]).not.toMatch(/not hex|secp256k1/)
    pins.keepOnly(new Set([A, B]))
    expect(pins.heldBack(C)).toBeUndefined()
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is told for every Account when the file can be neither read nor set aside', () => {
    const dir = folder()
    writeFileSync(join(dir, ACCOUNT_KEYS_FILE), 'not json')
    chmodSync(dir, 0o500)
    const lines: string[] = []
    const pins = createAccountKeyPins({ dir, log: (line) => { lines.push(line) } })
    chmodSync(dir, 0o700)
    lines.length = 0
    expect(pins.heldBack(A)).toMatch(/restart/i)
    expect(pins.put(A, NAME, K1)).toBe(false)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(A)
  })

  it('is nothing for an Account whose keys are held', () => {
    const pins = createAccountKeyPins({ dir: profileWith(), log: () => {} })
    expect(pins.heldBack(A)).toBeUndefined()
    expect(pins.heldBack(C)).toBeUndefined()
  })
})

describe('the keys of the Accounts that are not installed', () => {
  /** The pins of A, B and an entry for C this build cannot read, over a registry that lists `installed` and `unread` rows. */
  function over (options: { readonly installed?: readonly string[], readonly unread?: Readonly<Record<string, { readonly principals: readonly string[], readonly unnamed: boolean }>>, readonly whole?: boolean }): { readonly registry: SettledRegistry, readonly dir: string, readonly lines: string[] } {
    const dir = profileWith({ pins: [UNREAD_PINS], flags: [JSON.stringify(A), JSON.stringify(C)] })
    const registry: SettledRegistry = {
      entries: () => (options.installed ?? []).map((principal) => ({ principal, builtIn: false })) as never,
      loadedWholeFor: () => options.whole !== false,
      unreadPrincipalsOf: (origin) => options.unread?.[origin] ?? { principals: [], unnamed: false }
    }
    return { registry, dir, lines: [] }
  }

  it('go with the Account that was removed, and stay while an installed row, or a row this build cannot read, holds the Account', () => {
    const { registry, dir, lines } = over({ installed: [B], unread: { 'https://c.example': { principals: [C], unnamed: false } } })
    const pins = createAccountKeyPins({ dir, log: () => {} })
    expect(settlePins(pins, registry, (line) => { lines.push(line) })).toBe(true)
    const text = textOf(dir)
    expect(text).not.toContain(JSON.stringify(A))
    expect(text).toContain(UNREAD_PINS)
    expect(text).toContain(`"${B}"`)
    expect(createAccountKeyPins({ dir, log: () => {} }).changed(C)).toBe(true)
  })

  it('are all left while the installed list was not read whole, and the person is told in the log', () => {
    const { registry, dir, lines } = over({ installed: [B], whole: false })
    const before = textOf(dir)
    expect(settlePins(createAccountKeyPins({ dir, log: () => {} }), registry, (line) => { lines.push(line) })).toBe(false)
    expect(textOf(dir)).toBe(before)
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain(A)
  })

  it('are all left while a row this build cannot read names no Account', () => {
    const { registry, dir, lines } = over({ installed: [B], unread: { 'https://a.example': { principals: [], unnamed: true } } })
    const before = textOf(dir)
    expect(settlePins(createAccountKeyPins({ dir, log: () => {} }), registry, (line) => { lines.push(line) })).toBe(false)
    expect(textOf(dir)).toBe(before)
    expect(lines).toHaveLength(1)
  })
})

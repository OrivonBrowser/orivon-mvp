// The first public key an installed Account answered for each of its accounts, a scheme and a path, kept in
// `<userData>/wallet/account-keys.json` so that the Account is held to it for as long as it stays installed: across a restart, a switch
// off and on, and an update of its declaration. A different key for the same path would move the address a site was given, or one the
// person checked on their device, without a word. Written whole and atomically; a private session reads the copy it was given and keeps
// what it learns in memory. A key is never replaced and never evicted: past the limit a new one is refused, so a held key cannot be
// pushed out by an Account that answers for many paths.
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { ACCOUNT_KEYS_FILE, WALLET_DIR } from '../integrations/stored-file.js'
import type { SubsystemContext } from '../registry.js'

export { ACCOUNT_KEYS_FILE }
const VERSION = 1
/** The most keys held for one Account, and the most Accounts held for. */
export const MAX_PINS_PER_ACCOUNT = 4096
const MAX_ACCOUNTS = 256
const MAX_NAME = 1200
const KEY_HEX = /^(?:[0-9a-f]{64}|[0-9a-f]{66})$/
const MAX_FILE_CHARS = 8 * 1024 * 1024

/** The keys held for one Account, by the name of an account, a scheme and a path. */
export interface KeyPins {
  get: (name: string) => Uint8Array | undefined
  /** Holds `key`; false when it could not be held (the limit, or the file would not be written), and the key is then not believed. A name already held keeps its key. */
  put: (name: string, key: Uint8Array) => boolean
}

export interface AccountKeyPins {
  get: (principal: string, name: string) => Uint8Array | undefined
  put: (principal: string, name: string, key: Uint8Array) => boolean
  /** Forgets every principal not in `keep`: an Account that was removed starts with no key held if it is installed again. */
  keepOnly: (keep: ReadonlySet<string>) => void
}

export interface AccountKeyPinsOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  /** False for a private session: the file is read, and what is learned stays in memory. */
  readonly writable?: boolean
  readonly now?: () => number
  readonly log?: (message: string) => void
}

type Held = Map<string, Map<string, Uint8Array>>

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])
const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

function parse (text: string): Held | undefined {
  if (text.length > MAX_FILE_CHARS) return undefined
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || (value as { version?: unknown }).version !== VERSION) return undefined
  const pins = (value as { pins?: unknown }).pins
  if (typeof pins !== 'object' || pins === null || Array.isArray(pins) || Object.keys(pins).length > MAX_ACCOUNTS) return undefined
  const held: Held = new Map()
  for (const [principal, names] of Object.entries(pins)) {
    if (parsePrincipal(principal)?.kind !== 'integration' || typeof names !== 'object' || names === null || Array.isArray(names) || Object.keys(names).length > MAX_PINS_PER_ACCOUNT) return undefined
    const mine = new Map<string, Uint8Array>()
    for (const [name, hex] of Object.entries(names)) {
      if (name === '' || name.length > MAX_NAME || typeof hex !== 'string' || !KEY_HEX.test(hex)) return undefined
      mine.set(name, Uint8Array.from(Buffer.from(hex, 'hex')))
    }
    held.set(principal, mine)
  }
  return held
}

const serialize = (held: Held): string => JSON.stringify({
  version: VERSION,
  pins: Object.fromEntries([...held].map(([principal, names]) => [principal, Object.fromEntries([...names].map(([name, key]) => [name, hexOf(key)]))]))
})

export function createAccountKeyPins (options: AccountKeyPinsOptions = {}): AccountKeyPins {
  const { dir } = options
  const writable = options.writable !== false
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now

  function load (from: string): Held {
    const path = join(from, ACCOUNT_KEYS_FILE)
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[wallet] the keys held for installed Accounts could not be read: ${(error as Error).message}`)
      return new Map()
    }
    const held = parse(text)
    if (held !== undefined) return held
    // A file that is not one this version wrote is kept beside itself, and the Accounts are held to the first key they answer from now on.
    const aside = `${ACCOUNT_KEYS_FILE}.unreadable-${String(now())}`
    if (writable) {
      try {
        renameSync(path, join(from, aside))
        log(`[wallet] the file of keys held for installed Accounts was not one this version wrote, and was kept as ${aside}`)
      } catch (error) {
        log(`[wallet] the file of keys held for installed Accounts could not be set aside: ${(error as Error).message}`)
      }
    } else {
      log('[wallet] the copy of the keys held for installed Accounts was not one this version wrote, and is not used')
    }
    return new Map()
  }

  const held: Held = dir === undefined ? new Map() : load(dir)

  function save (): boolean {
    if (dir === undefined || !writable) return true
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileAtomic(join(dir, ACCOUNT_KEYS_FILE), `${serialize(held)}\n`, 0o600)
      return true
    } catch (error) {
      log(`[wallet] the keys held for installed Accounts could not be saved: ${(error as Error).message}`)
      return false
    }
  }

  return {
    get: (principal, name) => held.get(principal)?.get(name)?.slice(),
    put (principal, name, key) {
      if (name === '' || name.length > MAX_NAME) return false
      const mine = held.get(principal)
      const existing = mine?.get(name)
      if (existing !== undefined) return sameBytes(existing, key)
      if ((mine?.size ?? 0) >= MAX_PINS_PER_ACCOUNT || (mine === undefined && held.size >= MAX_ACCOUNTS)) return false
      const names = mine ?? new Map<string, Uint8Array>()
      names.set(name, key.slice())
      held.set(principal, names)
      if (save()) return true
      names.delete(name)
      if (names.size === 0) held.delete(principal)
      return false
    },
    keepOnly (keep) {
      const gone = [...held.keys()].filter((principal) => !keep.has(principal))
      if (gone.length === 0) return
      for (const principal of gone) held.delete(principal)
      save()
    }
  }
}

/** The keys of one principal, as the Account provider asks for them. */
export function scopedPins (pins: AccountKeyPins, principal: string): KeyPins {
  return { get: (name) => pins.get(principal, name), put: (name, key) => pins.put(principal, name, key) }
}

const made = new WeakMap<object, AccountKeyPins>()

/**
 * The keys held for the installed Accounts of this process, made the first time anything asks and found by the rest. A private session
 * reads the copy it was given. The keys of an Account are dropped as soon as the registry no longer lists it, and again at each change of the rows.
 */
export function accountKeyPinsOf (ctx: SubsystemContext): AccountKeyPins {
  const have = made.get(ctx)
  if (have !== undefined) return have
  const pins = createAccountKeyPins({ dir: join(ctx.app.getPath('userData'), WALLET_DIR), writable: !ctx.privateSession })
  const { integrations } = ctx
  if (integrations !== undefined) {
    const settle = (): void => { pins.keepOnly(new Set(integrations.entries().flatMap((entry) => entry.principal === undefined ? [] : [entry.principal]))) }
    settle()
    integrations.onChange(settle)
  }
  made.set(ctx, pins)
  return pins
}

// The first public key an installed Account answered for each of its accounts, a scheme and a path, kept in
// `<userData>/wallet/account-keys.json` so that the Account is held to it for as long as it stays installed: across a restart, a switch
// off and on, and an update of its declaration. A different key for the same path would move the address a site was given, or one the
// person checked on their device, without a word. Written whole and atomically; a private session reads the copy it was given and keeps
// what it learns in memory. A key is never replaced and never evicted: past the limit a new one is refused, so a held key cannot be
// pushed out by an Account that answers for many paths. What the file holds that this build cannot read stays in it as it was written, through
// every save, and holds nothing: a principal whose pins do not read is held to no key, and is answered by no new key either.
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { NO_KEPT, composeKept, keepsName, scanKept, writtenList, writtenMembers } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { ACCOUNT_KEYS_FILE, WALLET_DIR } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import type { SubsystemContext } from '../registry.js'

export { ACCOUNT_KEYS_FILE }
const VERSION = 1
/** The most keys held for one Account, and the most Accounts held for. */
export const MAX_PINS_PER_ACCOUNT = 4096
const MAX_ACCOUNTS = 256
const MAX_NAME = 1200
const KEY_HEX = /^(?:[0-9a-f]{64}|[0-9a-f]{66})$/
const MAX_FILE_CHARS = 8 * 1024 * 1024
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'pins', 'changed'])

/** The keys held for one Account, by the name of an account, a scheme and a path. */
export interface KeyPins {
  get: (name: string) => Uint8Array | undefined
  /** Holds `key`; false when it could not be held (the limit, or the file would not be written), and the key is then not believed. A name already held keeps its key. */
  put: (name: string, key: Uint8Array) => boolean
  /** Records that the Account answered another key for a name already held. */
  changed?: () => void
}

export interface AccountKeyPins {
  get: (principal: string, name: string) => Uint8Array | undefined
  put: (principal: string, name: string, key: Uint8Array) => boolean
  /** Records that the Account answered another key for a name already held; it stays recorded until the Account is removed. */
  markChanged: (principal: string) => void
  /** Whether the Account has answered another key for a name already held. */
  changed: (principal: string) => boolean
  /** Forgets every principal not in `keep`: an Account that was removed starts with no key held if it is installed again. */
  keepOnly: (keep: ReadonlySet<string>) => void
}

export interface AccountKeyPinsOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  /** False for a private session: the file is read, and what is learned stays in memory. */
  readonly writable?: boolean
  readonly now?: () => number
  /** The size a file is written up to, which is the size it is read up to. */
  readonly maxFileChars?: number
  readonly log?: (message: string) => void
}

type Held = Map<string, Map<string, Uint8Array>>

/** Where the entries this build cannot read stand among the ones it can, for the pins and for the flags, and the members of the file it does not know. */
interface Layout {
  readonly pins: KeptLayout
  readonly changed: KeptLayout
}

interface Loaded {
  readonly held: Held
  readonly changed: Set<string>
  readonly layout: Layout
  /** A file is there that could be neither read nor set aside: nothing is written over it. */
  readonly blocked?: boolean
}

interface Pinned {
  readonly principal: string
  readonly names: Map<string, Uint8Array>
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])
const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const isIntegration = (principal: unknown): principal is string => typeof principal === 'string' && parsePrincipal(principal)?.kind === 'integration'

/** The pins of a principal, from the member `[principal, names]` of the file's `pins`. */
const pinsShape: KeptShape<Pinned> = {
  read: (member) => {
    const [principal, names] = member as [string, unknown]
    const mine = pinsOf(principal, names)
    return mine === undefined ? undefined : { principal, names: mine }
  },
  keyOf: (pinned) => pinned.principal,
  nameOf: (member) => (member as [string, unknown])[0],
  write: (pinned) => `${JSON.stringify(pinned.principal)}:${JSON.stringify(Object.fromEntries([...pinned.names].map(([name, key]) => [name, hexOf(key)])))}`,
  limit: { max: MAX_ACCOUNTS, keep: 'first' }
}

/** The principals flagged as having answered another key. */
const changedShape: KeptShape<string> = {
  read: (value) => isIntegration(value) ? value : undefined,
  keyOf: (principal) => principal,
  write: (principal) => JSON.stringify(principal)
}

function parse (text: string, maxChars: number): Loaded | undefined {
  if (text.length > maxChars) return undefined
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null || (value as { version?: unknown }).version !== VERSION) return undefined
  const { pins, changed: flagged } = value as { pins?: unknown, changed?: unknown }
  if (typeof pins !== 'object' || pins === null || Array.isArray(pins)) return undefined
  // One principal that is not as this version writes it is not read and no other is: the rest stay held, and it stays in the file.
  const pinned = scanKept(pinsShape, writtenMembers(text, 'pins') ?? [], unknownMembers(undefined, text, FILE_KEYS))
  const seen = new Set<unknown>()
  const flags = Array.isArray(flagged) ? writtenList(flagged as unknown[], text, 'changed').filter((flag) => typeof flag.value !== 'string' || (!seen.has(flag.value) && seen.add(flag.value))) : []
  const flagged2 = scanKept(changedShape, flags, '')
  return {
    held: new Map(pinned.records.map((each) => [each.principal, each.names])),
    changed: new Set(flagged2.records),
    layout: { pins: pinned.layout, changed: flagged2.layout }
  }
}

function pinsOf (principal: string, names: unknown): Map<string, Uint8Array> | undefined {
  if (parsePrincipal(principal)?.kind !== 'integration' || typeof names !== 'object' || names === null || Array.isArray(names) || Object.keys(names).length > MAX_PINS_PER_ACCOUNT) return undefined
  const mine = new Map<string, Uint8Array>()
  for (const [name, hex] of Object.entries(names)) {
    if (name === '' || name.length > MAX_NAME || typeof hex !== 'string' || !KEY_HEX.test(hex)) return undefined
    mine.set(name, Uint8Array.from(Buffer.from(hex, 'hex')))
  }
  return mine
}

/** The text of the file for what is held, and the layout that text has: the entries this build cannot read stand where the file had them. */
function serialize (held: Held, changed: ReadonlySet<string>, layout: Layout): { readonly text: string, readonly layout: Layout } {
  const pinned = composeKept(pinsShape, [...held].map(([principal, names]) => ({ principal, names })), layout.pins)
  const flags = composeKept(changedShape, [...changed], layout.changed)
  const top = layout.pins.top === '' ? '' : `,${layout.pins.top}`
  return {
    text: `{"version":${String(VERSION)},"pins":{${pinned.parts.join(',')}},"changed":[${flags.parts.join(',')}]${top}}`,
    layout: { pins: pinned.layout, changed: flags.layout }
  }
}

export function createAccountKeyPins (options: AccountKeyPinsOptions = {}): AccountKeyPins {
  const { dir } = options
  const writable = options.writable !== false
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const maxChars = options.maxFileChars ?? MAX_FILE_CHARS

  const empty = (blocked = false): Loaded => ({ held: new Map(), changed: new Set(), layout: { pins: NO_KEPT, changed: NO_KEPT }, ...(blocked ? { blocked } : {}) })

  function load (from: string): Loaded {
    const path = join(from, ACCOUNT_KEYS_FILE)
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty()
      log(`[wallet] the keys held for installed Accounts could not be read, and nothing is written over them: ${(error as Error).message}`)
      return empty(true)
    }
    const loaded = parse(text, maxChars)
    if (loaded !== undefined) {
      const kept = loaded.layout.pins.kept.length + loaded.layout.changed.kept.length
      if (kept > 0) log(`[wallet] ${String(kept)} entries of the keys held for installed Accounts are not ones this build can use; they are kept as the file has them`)
      return loaded
    }
    // A file that is not one this version wrote is kept beside itself, and the Accounts are held to the first key they answer from now on.
    const aside = `${ACCOUNT_KEYS_FILE}.unreadable-${String(now())}`
    if (!writable) {
      log('[wallet] the copy of the keys held for installed Accounts was not one this version wrote, and is not used')
      return empty()
    }
    try {
      renameSync(path, join(from, aside))
      log(`[wallet] the file of keys held for installed Accounts was not one this version wrote, and was kept as ${aside}`)
      return empty()
    } catch (error) {
      log(`[wallet] the file of keys held for installed Accounts could not be set aside, and nothing is written over it: ${(error as Error).message}`)
      return empty(true)
    }
  }

  const loaded = dir === undefined ? empty() : load(dir)
  const { held, changed } = loaded
  let { layout } = loaded

  function save (): boolean {
    if (dir === undefined || !writable) return true
    if (loaded.blocked === true) return false
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const composed = serialize(held, changed, layout)
      writeFileAtomic(join(dir, ACCOUNT_KEYS_FILE), `${composed.text}\n`, 0o600)
      layout = composed.layout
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
      // The pins of this principal are in the file and cannot be read: which key was held for it cannot be told, so no key is believed.
      if (keepsName(layout.pins, principal)) return false
      const mine = held.get(principal)
      const existing = mine?.get(name)
      if (existing !== undefined) return sameBytes(existing, key)
      if ((mine?.size ?? 0) >= MAX_PINS_PER_ACCOUNT || (mine === undefined && held.size >= MAX_ACCOUNTS)) return false
      // What is written must load: a pin that would take the file past the size it is read up to is refused.
      const names = mine ?? new Map<string, Uint8Array>()
      names.set(name, key.slice())
      if (dir !== undefined && writable && serialize(mine === undefined ? new Map([...held, [principal, names]]) : held, changed, layout).text.length > maxChars) {
        if (mine === undefined) return false
        names.delete(name)
        return false
      }
      held.set(principal, names)
      if (save()) return true
      names.delete(name)
      if (names.size === 0) held.delete(principal)
      return false
    },
    markChanged (principal) {
      if (changed.has(principal)) return
      changed.add(principal)
      save()
    },
    changed: (principal) => changed.has(principal),
    keepOnly (keep) {
      const gone = [...held.keys(), ...changed].filter((principal) => !keep.has(principal))
      // The entries of an Account that was removed go with it, whether or not they could be read; one that names no Account stays.
      const unread = layout.pins.kept.filter((each) => isIntegration(each.name) && !keep.has(each.name))
      if (gone.length === 0 && unread.length === 0) return
      for (const principal of gone) {
        held.delete(principal)
        changed.delete(principal)
      }
      layout = { ...layout, pins: { ...layout.pins, kept: layout.pins.kept.filter((each) => !unread.includes(each)) } }
      save()
    }
  }
}

/** The keys of one principal, as the Account provider asks for them. */
export function scopedPins (pins: AccountKeyPins, principal: string): KeyPins {
  return { get: (name) => pins.get(principal, name), put: (name, key) => pins.put(principal, name, key), changed: () => { pins.markChanged(principal) } }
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

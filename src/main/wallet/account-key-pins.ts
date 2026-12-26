// The first public key an installed Account answered for each of its accounts, a scheme and a path, kept in
// `<userData>/wallet/account-keys.json` so that the Account is held to it for as long as it stays installed: across a restart, a switch
// off and on, and an update of its declaration. A different key for the same path would move the address a site was given, or one the
// person checked on their device, without a word. Written whole and atomically; a private session reads the copy it was given and keeps
// what it learns in memory. A key is never replaced and never evicted: past the limit a new one is refused, so a held key cannot be
// pushed out by an Account that answers for many paths. What the file holds that this build cannot read stays in it as it was written, through
// every save, and holds nothing: a principal whose pins do not read is held to no key, and is answered by no new key either. A file that is not one this
// version reads as a whole (another version, too large, not JSON) is copied beside itself and left as it is, and every Account is held to no key until it can be used.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { holdsPrincipal } from '../integrations/held-principal.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { NO_KEPT, composeKept, keepsName, keepsUnreadable, scanKept, writtenList, writtenMembers } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { ACCOUNT_KEYS_FILE, ACCOUNT_KEYS_NOT_COPIED, GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, WALLET_DIR, copyBeside, corruptCopiesOf, isRecord } from '../integrations/stored-file.js'
import type { StoreProblem } from '../integrations/stored-file.js'
import { unknownMembers } from '../integrations/unread-rows.js'
import { copiesBeside, setAside } from './aside-file.js'
import type { StartAgainResult } from './aside-file.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { SubsystemContext } from '../registry.js'

export { ACCOUNT_KEYS_FILE }
const VERSION = 1
/** The most keys held for one Account, and the most Accounts held for. */
export const MAX_PINS_PER_ACCOUNT = 4096
const MAX_ACCOUNTS = 256
/** The keys held for one site's own program, and where: enough for a coin's addresses, far below what the Account has room for. */
export const MAX_KEYS_PER_SITE = 512
export const SITE_KEYS_FILE = 'site-keys.json'
const MAX_NAME = 1200
const KEY_HEX = /^(?:[0-9a-f]{64}|[0-9a-f]{66})$/
const MAX_FILE_CHARS = 8 * 1024 * 1024
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'pins', 'changed', 'changedAt'])
/** Why an Account is answered by no new key, in words a row of the Integrations page can show after "Needs setup:". */
const UNREAD_WORDS = 'the keys saved for this Account are in a form this version of Orivon cannot read, so none is trusted; remove the Account and add it again'
const LIMIT_WORDS = 'the list of Accounts that keys are saved for is full, so no key is trusted for this one; remove an Account you no longer use, and restart Orivon'
const BLOCKED_REPORT = 'The file of keys saved for installed Accounts could not be used and was left as it is, so no Account key is trusted until it can be.'
const SPARED_REPORT = 'Saved keys of Accounts that are no longer installed are kept for now, because a file of the installed integrations cannot be fully read. Nothing uses them.'
/** What a row of the Integrations page says when the file could not be read at all: a restart may help. */
const READ_WORDS = 'the file of keys saved for installed Accounts could not be read and was left as it is, so no Account key is trusted until it can be; restart Orivon, and if this stays, check that wallet/account-keys.json in your profile folder can be opened'
const FORM_WORDS = 'the file of keys saved for installed Accounts is not one this version of Orivon can read, so it was left as it is and no Account key is trusted; open the Wallet page to set it aside and start again, or use the version of Orivon that wrote it'
const FORM_NO_COPY_WORDS = 'the file of keys saved for installed Accounts is not one this version of Orivon can read, so it was left as it is, and no copy of it could be kept, so do not delete it; open the Wallet page to set it aside and start again, or use the version of Orivon that wrote it; if setting it aside fails, check that the wallet folder of your profile can be written'
const PRIVATE_WORDS = 'this private window was not given a copy of the keys saved for installed Accounts that it can use, so no Account key is trusted in it; use the Account in a normal window'
/** What a copy of the file is called, followed by a time. */
export const PINS_ASIDE_PREFIX = `${ACCOUNT_KEYS_FILE}.unreadable-`

/** The name a key is held under: the account of the Account's own naming, the scheme and the path. */
export const pinName = (accountId: string, scheme: string, path: string): string => `${accountId}\n${scheme}\n${path}`

/** The keys held for one Account, by the name of an account, a scheme and a path (`pinName`). */
export interface KeyPins {
  get: (name: string) => Uint8Array | undefined
  /** Holds `key`; false when it could not be held (the limit, or the file would not be written), and the key is then not believed. A name already held keeps its key. */
  put: (name: string, key: Uint8Array) => boolean
  /** Records that the Account answered another key for a name already held. */
  changed?: () => void
  /** Why no new key is trusted for the Account, when that is why `put` would refuse (`AccountKeyPins.heldBack`). */
  heldBack?: () => string | undefined
}

export interface AccountKeyPins {
  get: (principal: string, name: string) => Uint8Array | undefined
  /** The keys held at a scheme and path, one for each account of the Account that answered there. */
  at: (principal: string, scheme: string, path: string) => readonly Uint8Array[]
  put: (principal: string, name: string, key: Uint8Array) => boolean
  /** Records that the Account answered another key for a name already held; it stays recorded until the Account is removed. */
  markChanged: (principal: string) => void
  /** Whether the Account has answered another key for a name already held. */
  changed: (principal: string) => boolean
  /** When it first did, or undefined when the file does not say. */
  changedSince: (principal: string) => number | undefined
  /** Forgets every principal not in `keep`: an Account that was removed starts with no key held if it is installed again. */
  keepOnly: (keep: ReadonlySet<string>) => void
  /** The person removed the Account: its keys, its flag and the entries of the file that name it and this build cannot read go, so that it starts with none if it is added again. */
  forget: (principal: string) => void
  /** Every principal the file holds an entry for, whether this build reads the entry or not. */
  pinned: () => readonly string[]
  /** Why `principal` is answered by no new key, in words that give the way out, or undefined when its keys are held. */
  heldBack: (principal: string) => string | undefined
  /** Says how many Accounts that are no longer installed have their keys kept because whether they are installed cannot be told; the report is told when it first is any. */
  setSpared: (count: number) => void
  /** How many Accounts that are no longer installed have their keys kept for now. */
  sparedCount: () => number
  /** Why the file is left as it is, or undefined when it can be used (or there is none). `form`: it is there and is not one this version reads; `copy` names the copy kept beside it, and is missing when none could be made. `read`: it could not be read. */
  blocked: () => PinsBlock | undefined
  /** The copies of a file of keys that stand beside it, by name. */
  asides: () => readonly string[]
  /** Moves a file of keys this build cannot read out of the way, keeping it, so that the Accounts are held to the first key each answers from then on. Only when the file still cannot be read, and never in a private session. */
  startAgain: () => StartAgainResult
}

export interface PinsBlock {
  readonly cause: 'form' | 'read'
  readonly copy?: string
}

export interface AccountKeyPinsOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  /** The file's name in `dir`, and how many keys one principal may hold in it; the Accounts' own when left out. */
  readonly file?: string
  readonly maxPerPrincipal?: number
  /** False for a private session: the file is read, and what is learned stays in memory. */
  readonly writable?: boolean
  readonly now?: () => number
  /** The size a file is written up to, which is the size it is read up to. */
  readonly maxFileChars?: number
  readonly log?: (message: string) => void
  /** Told, for a report, when entries are kept that this build cannot read and when the file is left as it is. The words are fixed, `detail` reaches the log only. */
  readonly noteProblem?: (problem: StoreProblem) => void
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
  /** When each flag was first set; a flag written without a time has none. */
  readonly times: Map<string, number>
  readonly layout: Layout
  /** A file is there that this build cannot use, because it could not be read or is not one it reads: nothing is written over it and no Account is held to a key. */
  readonly blocked?: PinsBlock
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

/** The principals flagged as having answered another key. A flag in another form that says which principal it is of goes with that principal. */
const changedShape: KeptShape<string> = {
  read: (value) => isIntegration(value) ? value : undefined,
  keyOf: (principal) => principal,
  nameOf: (value) => isRecord(value) ? (typeof value['principal'] === 'string' ? value['principal'] : undefined) : (typeof value === 'string' ? value : undefined),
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
  const { pins, changed: flagged, changedAt } = value as { pins?: unknown, changed?: unknown, changedAt?: unknown }
  if (typeof pins !== 'object' || pins === null || Array.isArray(pins)) return undefined
  // One principal that is not as this version writes it is not read and no other is: the rest stay held, and it stays in the file.
  const pinned = scanKept(pinsShape, writtenMembers(text, 'pins') ?? [], unknownMembers(undefined, text, FILE_KEYS))
  const seen = new Set<unknown>()
  const flags = Array.isArray(flagged) ? writtenList(flagged as unknown[], text, 'changed').filter((flag) => typeof flag.value !== 'string' || (!seen.has(flag.value) && seen.add(flag.value))) : []
  const flagged2 = scanKept(changedShape, flags, '')
  return {
    held: new Map(pinned.records.map((each) => [each.principal, each.names])),
    changed: new Set(flagged2.records),
    times: new Map(isRecord(changedAt) ? Object.entries(changedAt).flatMap(([principal, at]): Array<[string, number]> => typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? [[principal, at]] : []) : []),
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
function serialize (held: Held, changed: ReadonlySet<string>, times: ReadonlyMap<string, number>, layout: Layout): { readonly text: string, readonly layout: Layout } {
  const pinned = composeKept(pinsShape, [...held].map(([principal, names]) => ({ principal, names })), layout.pins)
  const flags = composeKept(changedShape, [...changed], layout.changed)
  const top = layout.pins.top === '' ? '' : `,${layout.pins.top}`
  const timed = [...times].filter(([principal]) => changed.has(principal))
  const at = timed.length === 0 ? '' : `,"changedAt":${JSON.stringify(Object.fromEntries(timed))}`
  return {
    text: `{"version":${String(VERSION)},"pins":{${pinned.parts.join(',')}},"changed":[${flags.parts.join(',')}]${at}${top}}`,
    layout: { pins: pinned.layout, changed: flags.layout }
  }
}

export function createAccountKeyPins (options: AccountKeyPinsOptions = {}): AccountKeyPins {
  const { dir } = options
  const writable = options.writable !== false
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const maxChars = options.maxFileChars ?? MAX_FILE_CHARS
  const file = options.file ?? ACCOUNT_KEYS_FILE
  const asidePrefix = `${file}.unreadable-`
  const perPrincipal = options.maxPerPrincipal ?? MAX_PINS_PER_ACCOUNT

  const empty = (blocked?: PinsBlock): Loaded => ({ held: new Map(), changed: new Set(), times: new Map(), layout: { pins: NO_KEPT, changed: NO_KEPT }, ...(blocked === undefined ? {} : { blocked }) })

  function load (from: string): Loaded {
    const path = join(from, file)
    let text: string
    try {
      text = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty()
      log(`[wallet] the keys held for installed Accounts could not be read, and nothing is written over them: ${(error as Error).message}`)
      options.noteProblem?.({ summary: BLOCKED_REPORT, code: 'account-keys-blocked', detail: 'the file could not be read' })
      return empty({ cause: 'read' })
    }
    const loaded = parse(text, maxChars)
    if (loaded !== undefined) {
      const kept = loaded.layout.pins.kept.length + loaded.layout.changed.kept.length
      if (kept > 0) {
        log(`[wallet] ${String(kept)} entries of the keys held for installed Accounts are not ones this build can use; they are kept as the file has them`)
        options.noteProblem?.({ summary: 'The file of keys saved for installed Accounts has entries that this version of Orivon does not use. They are kept as they are, and the Accounts they name are trusted with no key.', code: 'account-keys-kept', detail: `${String(kept)} entries` })
      }
      return loaded
    }
    // A file that is not one this version reads is a file of a newer version, a cut or an edited one: what it holds cannot be told, so no Account is held to a key,
    // a copy is kept beside it, and nothing is written over it.
    if (!writable) {
      const notCopied = text === ACCOUNT_KEYS_NOT_COPIED
      log(notCopied ? '[wallet] the profile\'s keys held for installed Accounts could not be copied for this private window, so none is used' : '[wallet] the copy of the keys held for installed Accounts was not one this version reads, and is not used')
      options.noteProblem?.({ summary: BLOCKED_REPORT, code: 'account-keys-blocked', detail: notCopied ? 'the profile\'s file could not be copied for this private window' : 'the copy given to this private window is not one this version reads' })
      return empty({ cause: 'form' })
    }
    try {
      const copy = copyBeside(path, asidePrefix, String(now()))
      log(`[wallet] the file of keys held for installed Accounts is not one this version reads; it is left as it is, with a copy kept as ${copy}, and no Account is held to a key until it can be used`)
      options.noteProblem?.({ summary: BLOCKED_REPORT, code: 'account-keys-blocked', detail: 'the file is not one this version reads; a copy was kept' })
      return empty({ cause: 'form', copy })
    } catch (error) {
      log(`[wallet] the file of keys held for installed Accounts is not one this version reads and no copy of it could be kept, and nothing is written over it: ${(error as Error).message}`)
      options.noteProblem?.({ summary: BLOCKED_REPORT, code: 'account-keys-blocked', detail: 'the file is not one this version reads; no copy could be kept' })
      return empty({ cause: 'form' })
    }
  }

  const loaded = dir === undefined ? empty() : load(dir)
  let { held, changed, times, layout, blocked } = loaded

  function save (): boolean {
    if (dir === undefined || !writable) return true
    if (blocked !== undefined) return false
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const composed = serialize(held, changed, times, layout)
      writeFileAtomic(join(dir, file), `${composed.text}\n`, 0o600)
      layout = composed.layout
      return true
    } catch (error) {
      log(`[wallet] the keys held for installed Accounts could not be saved: ${(error as Error).message}`)
      return false
    }
  }

  /** The principals told about in the log, so that an Account asked for a key at every call is named once. */
  const told = new Set<string>()
  let spared = 0

  function heldBack (principal: string): string | undefined {
    // The pins of this principal are in the file and cannot be read: which key was held for it cannot be told, so no key is believed.
    if (keepsUnreadable(layout.pins, principal)) return UNREAD_WORDS
    // They can be read but lie past the limit of Accounts the file is read up to: a key put beside them would be read as a second entry of the same Account.
    if (keepsName(layout.pins, principal)) return LIMIT_WORDS
    if (blocked === undefined) return undefined
    if (!writable) return PRIVATE_WORDS
    return blocked.cause === 'read' ? READ_WORDS : blocked.copy === undefined ? FORM_NO_COPY_WORDS : FORM_WORDS
  }

  /** Whether the file at `path` is one this version reads now. */
  function reads (path: string): boolean {
    try {
      return parse(readFileSync(path, 'utf8'), maxChars) !== undefined
    } catch {
      return false
    }
  }

  function startAgain (): StartAgainResult {
    if (dir === undefined || !writable || blocked?.cause !== 'form') return { ok: false, reason: 'not-blocked' }
    const path = join(dir, file)
    const aside = setAside(path, dir, blocked.copy, asidePrefix, () => reads(path), now())
    if (aside.kind === 'failed') {
      log(`[wallet] the file of keys held for installed Accounts could not be set aside: ${String(aside.error)}`)
      return { ok: false, reason: 'not-moved' }
    }
    // Moved: every Account starts with no key held. Mended, or moved out by hand: the file is read as it now is.
    const next = aside.kind === 'moved' ? empty() : load(dir)
    held = next.held
    changed = next.changed
    times = next.times
    layout = next.layout
    blocked = next.blocked
    told.clear()
    if (aside.kind === 'usable') return { ok: false, reason: 'not-blocked' }
    log(`[wallet] the file of keys held for installed Accounts was set aside by the person and is kept as ${aside.copy}`)
    return { ok: true, copy: aside.copy }
  }

  return {
    get: (principal, name) => held.get(principal)?.get(name)?.slice(),
    at: (principal, scheme, path) => [...held.get(principal) ?? []].flatMap(([name, key]) => name.endsWith(pinName('', scheme, path)) ? [key.slice()] : []),
    heldBack,
    setSpared (count) {
      if (count > 0 && spared === 0) options.noteProblem?.({ summary: SPARED_REPORT, code: 'account-keys-spared', detail: `${String(count)} Accounts` })
      spared = count
    },
    sparedCount: () => spared,
    blocked: () => blocked,
    asides: () => dir === undefined || !writable ? [] : copiesBeside(dir, asidePrefix),
    startAgain,
    pinned: () => [...new Set([...held.keys(), ...changed, ...[...layout.pins.kept, ...layout.changed.kept].flatMap((each) => isIntegration(each.name) ? [each.name] : [])])],
    put (principal, name, key) {
      if (name === '' || name.length > MAX_NAME) return false
      const why = heldBack(principal)
      if (why !== undefined) {
        if (!told.has(principal)) log(`[wallet] ${principal} is answered by no new key: ${why}`)
        told.add(principal)
        return false
      }
      const mine = held.get(principal)
      const existing = mine?.get(name)
      if (existing !== undefined) return sameBytes(existing, key)
      if ((mine?.size ?? 0) >= perPrincipal || (mine === undefined && held.size >= MAX_ACCOUNTS)) return false
      // What is written must load: a pin that would take the file past the size it is read up to is refused.
      const names = mine ?? new Map<string, Uint8Array>()
      names.set(name, key.slice())
      if (dir !== undefined && writable && serialize(mine === undefined ? new Map([...held, [principal, names]]) : held, changed, times, layout).text.length + 1 > maxChars) {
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
      times.set(principal, now())
      save()
    },
    changed: (principal) => changed.has(principal),
    changedSince: (principal) => times.get(principal),
    keepOnly (keep) {
      const gone = [...held.keys(), ...changed].filter((principal) => !keep.has(principal))
      // The entries of an Account that was removed go with it, whether or not they could be read; one that names no Account stays.
      const unread = layout.pins.kept.filter((each) => isIntegration(each.name) && !keep.has(each.name))
      const unreadFlags = layout.changed.kept.filter((each) => isIntegration(each.name) && !keep.has(each.name))
      if (gone.length === 0 && unread.length === 0 && unreadFlags.length === 0) return
      for (const principal of [...gone, ...[...unread, ...unreadFlags].flatMap((each) => each.name === undefined ? [] : [each.name])]) {
        held.delete(principal)
        changed.delete(principal)
        times.delete(principal)
        told.delete(principal)
      }
      layout = { pins: { ...layout.pins, kept: layout.pins.kept.filter((each) => !unread.includes(each)) }, changed: { ...layout.changed, kept: layout.changed.kept.filter((each) => !unreadFlags.includes(each)) } }
      save()
    },
    forget (principal) {
      const named = layout.pins.kept.filter((each) => each.name === principal)
      const flagged = layout.changed.kept.filter((each) => each.name === principal)
      if (!held.has(principal) && !changed.has(principal) && named.length === 0 && flagged.length === 0) return
      held.delete(principal)
      changed.delete(principal)
      times.delete(principal)
      told.delete(principal)
      layout = { pins: { ...layout.pins, kept: layout.pins.kept.filter((each) => !named.includes(each)) }, changed: { ...layout.changed, kept: layout.changed.kept.filter((each) => !flagged.includes(each)) } }
      save()
    }
  }
}

/** What the settling of the pins reads of the registry: the rows, whether a site's rows were all read, and what the rows this build cannot read name. */
export type SettledRegistry = Pick<IntegrationsService, 'entries' | 'loadedWholeFor' | 'unreadPrincipalsOf'>

/**
 * Settles the keys held for Accounts against the installed rows, each time it is called, and says whether it spared none.
 * - An Account that was installed at the last call and is not now was removed while this process ran: its keys, its flag and the entries of the file that name it go,
 *   whatever else is in doubt. This is the person's removal, and an Account added again starts with none.
 * - Any other Account that is not installed is forgotten only when nothing about it is in doubt: the rows of its site were all read, no row this build cannot read
 *   names no Account for its site, no row or record this build cannot read names it, and no copy of a file of the integrations was set aside (`aside`). Otherwise
 *   it keeps its keys, for a newer version that finds them gone would hold it to whichever key it answers first. Each Account is decided alone.
 */
export function createPinSettler (pins: AccountKeyPins, integrations: SettledRegistry, log: (message: string) => void, aside: () => boolean = () => false): () => boolean {
  let installed: ReadonlySet<string> | undefined
  return () => {
    let asideNow: boolean | undefined
    const inDoubt = (principal: string): boolean => {
      const parsed = parsePrincipal(principal)
      if (parsed?.kind !== 'integration') return false
      return !integrations.loadedWholeFor(parsed.origin) || integrations.unreadPrincipalsOf(parsed.origin).unnamed || holdsPrincipal(integrations, principal) || (asideNow ??= aside())
    }
    const keep = new Set(integrations.entries().flatMap((entry) => entry.principal === undefined ? [] : [entry.principal]))
    for (const principal of installed ?? []) if (!keep.has(principal)) pins.forget(principal)
    installed = new Set(keep)
    const spared = pins.pinned().filter((principal) => !keep.has(principal) && inDoubt(principal))
    for (const principal of spared) keep.add(principal)
    pins.keepOnly(keep)
    pins.setSpared(spared.length)
    if (spared.length > 0) log(`[wallet] the keys held for ${String(spared.length)} Accounts that are no longer installed are kept for now: a file of the installed integrations holds something this version cannot read, or a copy of one was set aside, so whether those Accounts are installed cannot be told`)
    return spared.length === 0
  }
}

/** The keys of one principal, as the Account provider asks for them. */
export function scopedPins (pins: AccountKeyPins, principal: string): KeyPins {
  return { get: (name) => pins.get(principal, name), put: (name, key) => pins.put(principal, name, key), changed: () => { pins.markChanged(principal) }, heldBack: () => pins.heldBack(principal) }
}

const made = new WeakMap<object, AccountKeyPins>()

/**
 * The keys held for the installed Accounts of this process, made the first time anything asks and found by the rest. A private session
 * reads the copy it was given. The keys of an Account are dropped as soon as the registry no longer lists it, and again at each change of the rows.
 */
export function accountKeyPinsOf (ctx: SubsystemContext): AccountKeyPins {
  const have = made.get(ctx)
  if (have !== undefined) return have
  const userData = ctx.app.getPath('userData')
  const pins = createAccountKeyPins({ dir: join(userData, WALLET_DIR), writable: !ctx.privateSession, noteProblem: (problem) => { noteProblem({ area: 'wallet', ...problem }) } })
  const { integrations } = ctx
  if (integrations !== undefined) {
    // Said once for as long as it stays true, not at every change of the rows.
    let said = ''
    const aside = (): boolean => [INSTALLED_FILE, GRANTS_FILE].some((file) => corruptCopiesOf(join(userData, INTEGRATIONS_DIR, file)).length > 0)
    const settled = createPinSettler(pins, integrations, (message) => { if (message !== said) console.warn(message); said = message }, aside)
    const settle = (): void => { if (settled()) said = '' }
    settle()
    integrations.onChange(settle)
  }
  made.set(ctx, pins)
  return pins
}

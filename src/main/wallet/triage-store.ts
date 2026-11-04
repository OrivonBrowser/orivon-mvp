// The one piece of the wallet that is kept: which group of addresses each caller is given and how far each code's counter
// has run (`../../wallet/address-groups.ts`). It lives in `<userData>/wallet/triage.json`, written whole and atomically, and
// is held in memory alone when no folder is given (a private session). The registry, not this file, says which Crypto is
// active and which list is a code's default.
import { randomInt } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isPersistableOrigin } from '../../broker/policy/origin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { emptyTriageState } from '../../wallet/address-groups.js'
import type { TriageEdit, TriageState } from '../../wallet/address-groups.js'
import { HARDENED } from '../../wallet/key-list.js'
import { parseTriageState, salvagedState } from '../../wallet/triage-state.js'

export const TRIAGE_FILE = 'triage.json'
export const TRIAGE_ASIDE_PREFIX = `${TRIAGE_FILE}.unreadable-`

/** A private session's separate groups count from a random point inside [2^30, 2^31 - 2^24): far above any index a profile hands out (10000 groups at most, from 20), and room for 2^24 groups. */
const PRIVATE_RANGE_FROM = 2 ** 30
const PRIVATE_RANGE_ROOM = 2 ** 24

/** Where a private session's separate groups start counting. Chosen at random, so two private sessions are unlikely to give one index to two sites. */
export function privateSeparateStart (random: (min: number, max: number) => number = randomInt): number {
  return random(PRIVATE_RANGE_FROM, HARDENED - PRIVATE_RANGE_ROOM)
}

export interface TriageStoreOptions {
  /** `<userData>/wallet`. Left out, nothing is read or written. */
  readonly dir?: string
  /** With no folder: where a group other than the main one starts counting, a range the profile's own counters never reach (`privateSeparateStart`). Ignored with a folder. */
  readonly separateFrom?: number
  readonly now?: () => number
  readonly log?: (message: string) => void
}

export type StoreEdit = TriageEdit | { readonly ok: false, readonly reason: 'unwritable' }

export interface TriageStore {
  state: () => TriageState
  /** Applies `change` and keeps what it answers. A refusal, or a file that cannot be written, leaves the state as it was: an index is never handed out that a restart would hand out again. */
  edit: (change: (state: TriageState) => TriageEdit) => StoreEdit
  /** Calls `listener` after each kept change. Returns the removal. */
  onChange: (listener: () => void) => () => void
}

/** A principal of a page that no grant of would be written to disk for: this computer, an unspecified address or plain `http` (security-model T13c). */
export function isLocalPrincipal (principal: string): boolean {
  const parsed = parsePrincipal(principal)
  const origin = parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : undefined
  if (origin === undefined) return false
  return !isPersistableOrigin(origin)
}

const persistable = (state: TriageState): TriageState => ({ ...state, choices: state.choices.filter((choice) => !isLocalPrincipal(choice.principal)) })

function load (dir: string, now: () => number, log: (message: string) => void): TriageState {
  const path = join(dir, TRIAGE_FILE)
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[wallet] the address groups could not be read: ${(error as Error).message}`)
    return emptyTriageState()
  }
  let json: unknown
  let parsed: ReturnType<typeof parseTriageState> | undefined
  try {
    json = JSON.parse(text) as unknown
    parsed = parseTriageState(json, { acceptPrincipal: (principal) => parsePrincipal(principal) !== null })
  } catch {
    parsed = undefined
  }
  if (parsed?.ok === true) return parsed.state
  const aside = `${TRIAGE_ASIDE_PREFIX}${String(now())}`
  try {
    renameSync(path, join(dir, aside))
    log(`[wallet] the address groups file was not one this version wrote, and was kept as ${aside}`)
  } catch (error) {
    log(`[wallet] the address groups file could not be set aside: ${(error as Error).message}`)
  }
  // What the file handed out stays handed out: starting from nothing would give the next site an address an earlier one holds.
  const salvaged = salvagedState(json)
  // Written at once: kept only in memory, a restart before the next edit would find no file and start the counters from nothing.
  try {
    writeFileAtomic(path, `${JSON.stringify(persistable(salvaged))}\n`, 0o600)
  } catch (error) {
    log(`[wallet] the address groups could not be saved: ${(error as Error).message}`)
  }
  return salvaged
}

export function createTriageStore (options: TriageStoreOptions = {}): TriageStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  let current = dir === undefined ? emptyTriageState(options.separateFrom) : load(dir, options.now ?? Date.now, log)
  const listeners = new Set<() => void>()
  return {
    state: () => current,
    edit (change) {
      const edit = change(current)
      if (!edit.ok) return edit
      if (dir !== undefined) {
        try {
          mkdirSync(dir, { recursive: true, mode: 0o700 })
          writeFileAtomic(join(dir, TRIAGE_FILE), `${JSON.stringify(persistable(edit.state))}\n`, 0o600)
        } catch (error) {
          log(`[wallet] the address groups could not be saved: ${(error as Error).message}`)
          return { ok: false, reason: 'unwritable' }
        }
      }
      current = edit.state
      for (const listener of [...listeners]) listener()
      return edit
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
